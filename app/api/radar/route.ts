import { NextRequest } from "next/server";
import {
  SOURCE_CATEGORIES,
  TRUSTED_SOURCES,
  type OpportunitySource,
  type SourceCategory,
} from "@/config/sources";
import {
  extractOpportunitiesFromPage,
  triageSearchResults,
  understandUser,
} from "@/lib/gemini";
import {
  dedupeSearchResults,
  getDaysAgoIso,
  getDomainFromUrl,
  getTodayIso,
  runWithConcurrency,
  slugifyKeyword,
  validateAndRankOpportunities,
} from "@/lib/pipeline-utils";
import {
  fetchTinyFishWithCache,
  searchTinyFish,
  TinyFishApiError,
  type TinySearchResult,
} from "@/lib/tinyfish";
import type {
  OpportunityItem,
  RadarEvent,
  SourceStatus,
} from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 300;

const OPEN_WEB_EXCLUDE_DOMAINS = [
  "instagram.com",
  "facebook.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "youtube.com",
  "reddit.com",
  "pinterest.com",
  "quora.com",
  "medium.com",
];

function formatFriendlyError(err: unknown): string {
  if (err instanceof TinyFishApiError) {
    return err.message;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/is missing in environment/i.test(msg)) {
    return "Missing API key in .env.local. Please add TINYFISH_API_KEY and GEMINI_API_KEY in the project root .env.local and restart the dev server.";
  }
  if (/401|api[_ ]key|API_KEY_INVALID|unauthenticated|permission/i.test(msg)) {
    return "Your API key looks wrong";
  }
  if (/429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(msg)) {
    return "Too many requests, wait a minute";
  }
  if (/402|credit|billing/i.test(msg)) {
    return "Daily free limit reached";
  }
  if (/fetch|network|econnrefused|enotfound|timeout/i.test(msg)) {
    return "Couldn't reach TinyFish";
  }
  return "Something went wrong while scanning opportunities. Please try again.";
}

function matchSourceForUrl(
  url: string,
  sources: OpportunitySource[]
): OpportunitySource | undefined {
  const domain = getDomainFromUrl(url);
  return sources.find(
    (s) => domain === s.domain || domain.endsWith(`.${s.domain}`)
  );
}

export async function POST(req: NextRequest) {
  let body: {
    lookingFor?: string;
    profile?: string;
    categories?: string[];
  };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid request body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const lookingFor = (body.lookingFor ?? "").trim();
  const profile = (body.profile ?? "").trim();
  const requestedCategories = Array.isArray(body.categories)
    ? body.categories.filter((c): c is SourceCategory =>
        SOURCE_CATEGORIES.includes(c as SourceCategory)
      )
    : [];

  if (!lookingFor) {
    return new Response(
      JSON.stringify({ error: "Please enter what you are looking for." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: RadarEvent) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
        );
      };

      try {
        const todayIso = getTodayIso();
        const afterDateIso = getDaysAgoIso(60);

        // STEP 1 - UNDERSTAND
        send({
          type: "stage",
          stage: "understanding",
          message: "Understanding your profile and goals...",
        });

        const understood = await understandUser({
          lookingFor,
          profile,
          selectedCategories: requestedCategories,
          todayIso,
        });

        console.log("[Step 1 - Understand] Categories:", understood.categories);
        console.log("[Step 1 - Understand] Keywords:", understood.keywords);
        console.log(
          "[Step 1 - Understand] Generated queries:",
          understood.search_queries
        );

        send({ type: "understood", data: understood });

        // STEP 2 - GATHER (A and B in parallel)
        send({
          type: "stage",
          stage: "searching",
          message: "Searching trusted sites and preparing source pages...",
        });

        const selectedSources = TRUSTED_SOURCES.filter((s) =>
          understood.categories.includes(s.category)
        );
        const selectedDomains = Array.from(
          new Set(selectedSources.map((s) => s.domain))
        );

        // A) Keyword search on trusted sites + 1 open-web search
        const searchPromise = (async () => {
          const trustedSearchPromises = understood.search_queries.map((q) =>
            searchTinyFish({
              query: q,
              location: "IN",
              language: "en",
              after_date: afterDateIso,
              include_domains: selectedDomains,
            })
          );

          const openWebPromise = searchTinyFish({
            query: understood.search_queries[0] || lookingFor,
            location: "IN",
            language: "en",
            after_date: afterDateIso,
            exclude_domains: OPEN_WEB_EXCLUDE_DOMAINS,
          });

          const responses = await Promise.all([
            ...trustedSearchPromises,
            openWebPromise,
          ]);

          const merged: TinySearchResult[] = responses.flatMap(
            (r) => r.results
          );
          const deduped = dedupeSearchResults(merged, 3);
          console.log(
            `[Step 2A - Search] Raw results: ${merged.length}, deduped (max 3/domain): ${deduped.length}`
          );
          return deduped;
        })();

        // B) Source listing pages (+ Internshala top 2 keyword URLs)
        const listingUrlsPromise = (async () => {
          const urls = selectedSources.map((s) => ({
            url: s.url,
            source: s,
            isInternshalaKeywordUrl: false,
          }));

          const hasInternships =
            understood.categories.includes("Internships");
          const internshalaSource = selectedSources.find(
            (s) => s.domain === "internshala.com"
          );

          if (hasInternships && internshalaSource) {
            const topSlugs = understood.keywords
              .map(slugifyKeyword)
              .filter((slug) => slug.length >= 2)
              .slice(0, 2);

            for (const slug of topSlugs) {
              urls.push({
                url: `https://internshala.com/internships/${slug}-internship/`,
                source: internshalaSource,
                isInternshalaKeywordUrl: true,
              });
            }
          }

          return urls;
        })();

        const [searchResults, listingEntries] = await Promise.all([
          searchPromise,
          listingUrlsPromise,
        ]);

        // STEP 3 - TRIAGE SEARCH RESULTS
        const triaged = await triageSearchResults({
          results: searchResults,
          keywords: understood.keywords,
          todayIso,
        });
        console.log("[Step 3 - Triage] Selected URLs:", triaged);

        // STEP 4 - FETCH
        send({
          type: "stage",
          stage: "reading",
          message: "Reading live opportunity pages...",
        });

        const urlMetaMap = new Map<
          string,
          {
            label: string;
            sourceName: string;
            sourceDomain: string;
            isInternshalaKeywordUrl: boolean;
          }
        >();

        for (const entry of listingEntries) {
          urlMetaMap.set(entry.url, {
            label: entry.isInternshalaKeywordUrl
              ? `${entry.source.name} (${entry.url.split("/").slice(-2, -1)[0]})`
              : entry.source.name,
            sourceName: entry.source.name,
            sourceDomain: entry.source.domain,
            isInternshalaKeywordUrl: entry.isInternshalaKeywordUrl,
          });
        }

        for (const t of triaged) {
          if (!urlMetaMap.has(t.url)) {
            const matched = matchSourceForUrl(t.url, TRUSTED_SOURCES);
            const domain = getDomainFromUrl(t.url);
            urlMetaMap.set(t.url, {
              label: matched ? matched.name : domain,
              sourceName: matched ? matched.name : domain,
              sourceDomain: matched ? matched.domain : domain,
              isInternshalaKeywordUrl: false,
            });
          }
        }

        const allUrlsToFetch = Array.from(urlMetaMap.keys());
        for (const u of allUrlsToFetch) {
          const meta = urlMetaMap.get(u)!;
          send({
            type: "page_reading",
            url: u,
            label: meta.label,
            status: "fetching",
          });
        }

        const fetchResponse = await fetchTinyFishWithCache(allUrlsToFetch);

        const pageByUrl = new Map<string, string>();
        for (const page of fetchResponse.results) {
          const text = page.text ?? "";
          if (page.url) pageByUrl.set(page.url, text);
          if (page.final_url) pageByUrl.set(page.final_url, text);
        }

        const errorByUrl = new Map<string, string>();
        for (const err of fetchResponse.errors) {
          errorByUrl.set(err.url, err.error);
        }

        const sourceStatusMap = new Map<string, SourceStatus>();
        for (const s of TRUSTED_SOURCES) {
          const isSelected = selectedSources.some((sel) => sel.url === s.url);
          sourceStatusMap.set(s.url, {
            name: s.name,
            url: s.url,
            domain: s.domain,
            category: s.category,
            jsHeavy: s.jsHeavy,
            status: isSelected ? "failed" : "unused",
            chars: 0,
            opportunitiesFound: 0,
          });
        }

        const pagesToExtract: Array<{
          url: string;
          text: string;
          sourceName: string;
          sourceDomain: string;
        }> = [];

        for (const u of allUrlsToFetch) {
          const meta = urlMetaMap.get(u)!;
          const text = pageByUrl.get(u) ?? "";
          const hasError = errorByUrl.has(u) || !pageByUrl.has(u);
          const chars = text.length;

          const status: "ok" | "thin" | "failed" = hasError
            ? "failed"
            : chars >= 500
              ? "ok"
              : "thin";

          console.log(
            `[Step 4 - Fetch] ${meta.label} (${u}) -> ${status} (${chars} chars)`
          );

          send({
            type: "page_reading",
            url: u,
            label: meta.label,
            status,
            chars,
          });

          // Update source status if this is a primary listing URL
          const sourceStatus = sourceStatusMap.get(u);
          if (sourceStatus) {
            sourceStatus.status = status;
            sourceStatus.chars = chars;
          }

          if (meta.isInternshalaKeywordUrl && (status === "failed" || status === "thin")) {
            // Ignore Internshala keyword URL if it fails or returns thin text
            continue;
          }

          if (!hasError && chars >= 150) {
            pagesToExtract.push({
              url: u,
              text,
              sourceName: meta.sourceName,
              sourceDomain: meta.sourceDomain,
            });
          }
        }

        send({
          type: "sources",
          sources: Array.from(sourceStatusMap.values()),
        });

        // STEP 5 - EXTRACT AND MATCH (max 2 at a time to respect Gemini free-tier RPM)
        const rankedPagesToExtract = pagesToExtract
          .sort((a, b) => b.text.length - a.text.length)
          .slice(0, 10);

        send({
          type: "stage",
          stage: "matching",
          message: `Extracting and matching opportunities from ${rankedPagesToExtract.length} pages...`,
        });

        const extractedLists = await runWithConcurrency(
          rankedPagesToExtract,
          2,
          async (page) => {
            try {
              const items = await extractOpportunitiesFromPage({
                text: page.text,
                url: page.url,
                sourceName: page.sourceName,
                sourceDomain: page.sourceDomain,
                todayIso,
                keywords: understood.keywords,
                profile,
              });
              console.log(
                `[Step 5 - Extract] ${page.sourceName} (${page.url}) -> ${items.length} item(s)`
              );
              return items;
            } catch (err) {
              console.warn(
                `[Step 5 - Extract] Failed for ${page.url}:`,
                err instanceof Error ? err.message : err
              );
              return [] as OpportunityItem[];
            }
          }
        );

        const allExtracted = extractedLists.flat();

        // STEP 6 - VALIDATE AND RANK
        const { opportunities, droppedExpiredCount } =
          validateAndRankOpportunities(allExtracted, todayIso);

        console.log(
          `[Step 6 - Validate & Rank] Extracted: ${allExtracted.length}, Dropped expired: ${droppedExpiredCount}, Final ranked: ${opportunities.length}`
        );

        // Count opportunities found per source
        for (const opp of opportunities) {
          for (const st of sourceStatusMap.values()) {
            if (
              st.name === opp.source_name ||
              st.domain === opp.source_domain
            ) {
              st.opportunitiesFound += 1;
            }
          }
        }

        const finalSources = Array.from(sourceStatusMap.values());

        send({
          type: "result",
          opportunities,
          droppedExpiredCount,
          sources: finalSources,
        });

        send({
          type: "stage",
          stage: "done",
          message: `Found ${opportunities.length} open opportunities.`,
        });
      } catch (err) {
        console.error("[Radar Pipeline Error]", err);
        send({
          type: "error",
          message: formatFriendlyError(err),
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
