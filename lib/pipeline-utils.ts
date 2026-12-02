import type { OpportunityItem } from "@/lib/types";

export function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getDaysAgoIso(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export function slugifyKeyword(keyword: string): string {
  return keyword
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function getDomainFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "unknown";
  }
}

export function dedupeSearchResults<T extends { url: string }>(
  items: T[],
  maxPerDomain = 3
): T[] {
  const seenUrls = new Set<string>();
  const domainCounts = new Map<string, number>();
  const out: T[] = [];

  for (const item of items) {
    if (!item.url) continue;
    const normalizedUrl = item.url.split("#")[0].replace(/\/+$/, "");
    if (seenUrls.has(normalizedUrl)) continue;

    const domain = getDomainFromUrl(item.url);
    const count = domainCounts.get(domain) ?? 0;
    if (count >= maxPerDomain) continue;

    seenUrls.add(normalizedUrl);
    domainCounts.set(domain, count + 1);
    out.push(item);
  }

  return out;
}

function normalizeKey(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function infoScore(item: OpportunityItem): number {
  let score = item.fit_score;
  if (item.deadline_iso) score += 5;
  if (item.stipend_or_prize) score += 2;
  if (item.evidence) score += 1;
  if (item.eligibility) score += 1;
  return score;
}

export function validateAndRankOpportunities(
  items: OpportunityItem[],
  todayIso: string
): { opportunities: OpportunityItem[]; droppedExpiredCount: number } {
  let droppedExpiredCount = 0;
  const active: OpportunityItem[] = [];

  for (const item of items) {
    if (item.deadline_iso && item.deadline_iso < todayIso) {
      droppedExpiredCount += 1;
      continue;
    }

    active.push({
      ...item,
      deadline_text: item.deadline_iso
        ? item.deadline_text
        : "Deadline not listed - check link",
    });
  }

  // Dedupe by normalized title + organization, keeping the one with more info
  const dedupedMap = new Map<string, OpportunityItem>();
  for (const item of active) {
    const key = `${normalizeKey(item.title)}::${normalizeKey(item.organization)}`;
    const existing = dedupedMap.get(key);
    if (!existing || infoScore(item) > infoScore(existing)) {
      dedupedMap.set(key, item);
    }
  }

  const ranked = Array.from(dedupedMap.values()).sort((a, b) => {
    if (b.fit_score !== a.fit_score) {
      return b.fit_score - a.fit_score;
    }
    if (a.deadline_iso && b.deadline_iso) {
      return a.deadline_iso.localeCompare(b.deadline_iso);
    }
    if (a.deadline_iso) return -1;
    if (b.deadline_iso) return 1;
    return 0;
  });

  return {
    opportunities: ranked.slice(0, 30),
    droppedExpiredCount,
  };
}

export async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let idx = 0;

  async function next(): Promise<void> {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await worker(items[current]);
    }
  }

  const workers = Array.from(
    { length: Math.min(limit, Math.max(1, items.length)) },
    () => next()
  );
  await Promise.all(workers);
  return results;
}
