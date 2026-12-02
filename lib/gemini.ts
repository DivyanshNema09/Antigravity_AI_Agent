import { GoogleGenAI } from "@google/genai";
import { SOURCE_CATEGORIES, type SourceCategory } from "@/config/sources";
import type { TinySearchResult } from "@/lib/tinyfish";
import type {
  OpportunityItem,
  OpportunityMode,
  OpportunityType,
  TriagedUrl,
  UnderstoodProfile,
} from "@/lib/types";

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const FALLBACK_MODELS = ["gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-3.8-flash"];

const exhaustedOrMissingModels = new Set<string>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Concurrency limiter for Gemini (max 2 parallel calls to avoid free-tier 429 bursts)
const MAX_GEMINI_CONCURRENT = 2;
let geminiActive = 0;
const geminiQueue: Array<() => void> = [];

async function withGeminiLimit<T>(fn: () => Promise<T>): Promise<T> {
  if (geminiActive >= MAX_GEMINI_CONCURRENT) {
    await new Promise<void>((resolve) => {
      geminiQueue.push(() => {
        geminiActive += 1;
        resolve();
      });
    });
  } else {
    geminiActive += 1;
  }

  try {
    return await fn();
  } finally {
    geminiActive = Math.max(0, geminiActive - 1);
    const next = geminiQueue.shift();
    if (next) next();
  }
}

function getCandidateModels(primaryModel: string): string[] {
  const ordered = Array.from(new Set([primaryModel, ...FALLBACK_MODELS]));
  const available = ordered.filter((m) => !exhaustedOrMissingModels.has(m));
  return available.length > 0 ? available : ordered;
}

async function generateJsonText(prompt: string): Promise<string | undefined> {
  const { ai, model: primaryModel } = getGeminiClient();

  return withGeminiLimit(async () => {
    const candidates = getCandidateModels(primaryModel);
    let lastError: unknown;

    for (const candidateModel of candidates) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await ai.models.generateContent({
            model: candidateModel,
            contents: prompt,
            config: {
              responseMimeType: "application/json",
            },
          });
          return response.text;
        } catch (err) {
          lastError = err;
          const msg = err instanceof Error ? err.message : String(err);
          const isDailyQuota = /PerDay|FreeTier|free_tier/i.test(msg);
          const isNotFound = /404|NOT_FOUND|no longer available/i.test(msg);
          const isRateLimit = /429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(msg);

          if (isNotFound || isDailyQuota) {
            console.warn(
              `[Gemini] Model ${candidateModel} unavailable or daily quota exhausted; switching to fallback model.`
            );
            exhaustedOrMissingModels.add(candidateModel);
            break;
          }

          if (isRateLimit && attempt === 0) {
            console.warn(
              `[Gemini] ${candidateModel} hit 429 rate limit, retrying in 3s...`
            );
            await sleep(3000);
            continue;
          }

          if (isRateLimit) {
            console.warn(
              `[Gemini] ${candidateModel} still rate-limited; trying next fallback model.`
            );
            break;
          }

          // Transient network error: try next candidate
          if (/fetch failed|timeout|network/i.test(msg)) {
            console.warn(
              `[Gemini] Network error on ${candidateModel}; trying next fallback model.`
            );
            break;
          }

          throw err;
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("Gemini request failed across all models");
  });
}

function getGeminiClient(): { ai: GoogleGenAI; model: string } {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is missing in environment");
  }
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  return { ai: new GoogleGenAI({ apiKey }), model };
}

function parseJsonSafe<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    return fallback;
  }
}

export async function understandUser(params: {
  lookingFor: string;
  profile: string;
  selectedCategories: SourceCategory[];
  todayIso: string;
}): Promise<UnderstoodProfile> {
  const categoryHint =
    params.selectedCategories.length > 0
      ? `The user pre-selected these categories: ${params.selectedCategories.join(", ")}.`
      : `Choose relevant categories from: ${SOURCE_CATEGORIES.join(", ")}.`;

  const prompt = `You are helping an Indian college student find currently open opportunities.
Today's date: ${params.todayIso}
What they are looking for: ${params.lookingFor}
Student profile: ${params.profile || "Indian college student"}
${categoryHint}

Return strictly valid JSON with this exact shape:
{
  "categories": ["...from: ${SOURCE_CATEGORIES.join(", ")}"],
  "keywords": ["5 to 8 specific keywords, e.g. machine learning, NLP, Python, stipend"],
  "skills": ["extracted technical or domain skills"],
  "level": "1st year | 2nd year | 3rd year | final year | graduate",
  "location_preference": "remote | <city> | any",
  "search_queries": [
    "5 short, specific search queries combining keywords with opportunity words like 'internship apply', 'hackathon registration open', 'scholarship 2026-27 last date', 'fellowship 2027 apply'"
  ]
}`;

  const rawText = await generateJsonText(prompt);
  const parsed = parseJsonSafe<Partial<UnderstoodProfile>>(rawText, {});

  const validCategories = (parsed.categories ?? []).filter((c): c is SourceCategory =>
    SOURCE_CATEGORIES.includes(c as SourceCategory)
  );

  return {
    categories:
      params.selectedCategories.length > 0
        ? params.selectedCategories
        : validCategories.length > 0
          ? validCategories
          : ["Internships", "Hackathons"],
    keywords: Array.isArray(parsed.keywords) ? parsed.keywords.slice(0, 8) : [],
    skills: Array.isArray(parsed.skills) ? parsed.skills : [],
    level: parsed.level || "undergraduate",
    location_preference: parsed.location_preference || "any",
    search_queries:
      Array.isArray(parsed.search_queries) && parsed.search_queries.length > 0
        ? parsed.search_queries.slice(0, 5)
        : [params.lookingFor].filter(Boolean),
  };
}

export async function triageSearchResults(params: {
  results: TinySearchResult[];
  keywords: string[];
  todayIso: string;
}): Promise<TriagedUrl[]> {
  if (params.results.length === 0) return [];

  const compact = params.results.slice(0, 40).map((r) => ({
    title: r.title,
    snippet: r.snippet ?? "",
    url: r.url,
    date: r.date ?? "",
  }));

  const prompt = `Today's date is ${params.todayIso}.
User keywords: ${params.keywords.join(", ")}

Below are search results. Pick up to 8 most promising URLs that look like a SPECIFIC opportunity page or a live listing page for currently open or upcoming opportunities.
REJECT listicles ("top 10", "best", "how to", "tips"), news recaps, winners/results pages, and anything clearly past its date.

Search results:
${JSON.stringify(compact, null, 2)}

Return strictly valid JSON array of up to 8 objects:
[{ "url": "...", "reason": "short reason why it is promising and current" }]`;

  const rawText = await generateJsonText(prompt);
  const parsed = parseJsonSafe<TriagedUrl[]>(rawText, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((item) => item && typeof item.url === "string" && item.url.startsWith("http"))
    .slice(0, 8);
}

const VALID_TYPES = new Set<OpportunityType>([
  "Internship",
  "Hackathon",
  "Competition",
  "Scholarship",
  "Fellowship",
  "Open Source",
]);

const VALID_MODES = new Set<OpportunityMode>([
  "Online",
  "In-person",
  "Hybrid",
  "Remote",
  "Unknown",
]);

export async function extractOpportunitiesFromPage(params: {
  text: string;
  url: string;
  sourceName: string;
  sourceDomain: string;
  todayIso: string;
  keywords: string[];
  profile: string;
}): Promise<OpportunityItem[]> {
  const truncatedText = params.text.slice(0, 20_000);

  const prompt = `Today's date: ${params.todayIso}
Page URL: ${params.url}
Source Name: ${params.sourceName}
User Keywords: ${params.keywords.join(", ")}
Student Profile: ${params.profile || "Indian college student"}

Extract ONLY real, specific opportunities that are currently open or upcoming as of today (${params.todayIso}). Ignore ads, navigation, and expired items. If the page only shows past dates or the program is between cycles, return an empty array. NEVER invent or guess deadlines.
Return a JSON array, max 10 items:
[{
  "title": "...",
  "organization": "...",
  "type": "Internship|Hackathon|Competition|Scholarship|Fellowship|Open Source",
  "mode": "Online|In-person|Hybrid|Remote|Unknown",
  "location": "...",
  "deadline_text": "...",
  "deadline_iso": "YYYY-MM-DD or null",
  "eligibility": "one line",
  "stipend_or_prize": "string or null",
  "link": "the specific opportunity URL if present in the page, otherwise ${params.url}",
  "evidence": "short quote from the page showing the deadline or open status",
  "keyword_matches": ["which user keywords it matches"],
  "fit_score": 1,
  "why_it_fits": "one sentence written directly to the student"
}]

Page Text:
${truncatedText}`;

  const rawText = await generateJsonText(prompt);
  const parsed = parseJsonSafe<Array<Record<string, unknown>>>(rawText, []);
  if (!Array.isArray(parsed)) return [];

  return parsed.slice(0, 10).map((item) => {
    const rawType = String(item.type ?? "Opportunity");
    const type: OpportunityType = VALID_TYPES.has(rawType as OpportunityType)
      ? (rawType as OpportunityType)
      : "Internship";
    const rawMode = String(item.mode ?? "Unknown");
    const mode: OpportunityMode = VALID_MODES.has(rawMode as OpportunityMode)
      ? (rawMode as OpportunityMode)
      : "Unknown";
    const rawScore = Number(item.fit_score);
    const fit_score = Number.isFinite(rawScore)
      ? Math.min(10, Math.max(1, Math.round(rawScore)))
      : 5;

    const rawLink = typeof item.link === "string" && item.link.startsWith("http")
      ? item.link
      : params.url;

    const rawDeadlineIso =
      typeof item.deadline_iso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.deadline_iso)
        ? item.deadline_iso
        : null;

    return {
      title: String(item.title ?? "Untitled Opportunity").trim(),
      organization: String(item.organization ?? params.sourceName).trim(),
      type,
      mode,
      location: String(item.location ?? "India / Online").trim(),
      deadline_text: String(
        item.deadline_text ?? (rawDeadlineIso ? rawDeadlineIso : "Deadline not listed - check link")
      ).trim(),
      deadline_iso: rawDeadlineIso,
      eligibility: String(item.eligibility ?? "Check opportunity page for details").trim(),
      stipend_or_prize:
        item.stipend_or_prize && String(item.stipend_or_prize).trim() !== "null"
          ? String(item.stipend_or_prize).trim()
          : null,
      link: rawLink,
      evidence: String(item.evidence ?? "").trim(),
      keyword_matches: Array.isArray(item.keyword_matches)
        ? item.keyword_matches.map((k) => String(k))
        : [],
      fit_score,
      why_it_fits: String(item.why_it_fits ?? "Matches your profile and search.").trim(),
      source_name: params.sourceName,
      source_domain: params.sourceDomain,
    };
  });
}
