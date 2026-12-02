export interface TinySearchResult {
  position?: number;
  title: string;
  snippet?: string;
  url: string;
  site_name?: string;
  date?: string;
}

export interface TinySearchResponse {
  query?: string;
  results: TinySearchResult[];
  total_results?: number;
  page?: number;
}

export interface TinyFetchPage {
  url: string;
  final_url?: string;
  title?: string;
  description?: string;
  language?: string;
  format?: string;
  text: string;
}

export interface TinyFetchError {
  url: string;
  error: string;
}

export interface TinyFetchResponse {
  results: TinyFetchPage[];
  errors: TinyFetchError[];
}

export class TinyFishApiError extends Error {
  status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "TinyFishApiError";
    this.status = status;
  }
}

export function mapTinyFishError(status?: number): string {
  if (status === 401) return "Your API key looks wrong";
  if (status === 429) return "Too many requests, wait a minute";
  if (status === 402) return "Daily free limit reached";
  return "Couldn't reach TinyFish";
}

function getApiKey(): string {
  const key = process.env.TINYFISH_API_KEY?.trim();
  if (!key) {
    throw new TinyFishApiError("Your API key looks wrong", 401);
  }
  return key;
}

// Concurrency limiter: max 4 parallel TinyFish calls
const MAX_CONCURRENT = 4;
let activeCount = 0;
const waitQueue: Array<() => void> = [];

async function acquireSlot(): Promise<void> {
  if (activeCount < MAX_CONCURRENT) {
    activeCount += 1;
    return;
  }
  await new Promise<void>((resolve) => {
    waitQueue.push(() => {
      activeCount += 1;
      resolve();
    });
  });
}

function releaseSlot(): void {
  activeCount = Math.max(0, activeCount - 1);
  const next = waitQueue.shift();
  if (next) next();
}

export async function withTinyFishLimit<T>(fn: () => Promise<T>): Promise<T> {
  await acquireSlot();
  try {
    return await fn();
  } finally {
    releaseSlot();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchWithRetry429(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  return withTinyFishLimit(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      let res: Response;
      try {
        res = await fetch(url, {
          ...init,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new TinyFishApiError(mapTinyFishError());
      }

      if (res.status === 429) {
        const bodyText = await res.text().catch(() => "");
        if (bodyText.includes("free_allowance_exhausted")) {
          throw new TinyFishApiError("Daily free limit reached", 402);
        }
        if (attempt < 2) {
          const waitMs = (attempt + 1) * 3000;
          console.warn(
            `[TinyFish] Hit 429 rate limit, retrying in ${waitMs / 1000}s...`
          );
          await sleep(waitMs);
          continue;
        }
        throw new TinyFishApiError(mapTinyFishError(429), 429);
      }

      if (!res.ok) {
        throw new TinyFishApiError(mapTinyFishError(res.status), res.status);
      }

      return res;
    }

    throw new TinyFishApiError(mapTinyFishError(429), 429);
  });
}

let loggedFirstSearch = false;

export interface SearchParams {
  query: string;
  location?: string;
  language?: string;
  after_date?: string;
  include_domains?: string[];
  exclude_domains?: string[];
}

export async function searchTinyFish(
  params: SearchParams
): Promise<TinySearchResponse> {
  const apiKey = getApiKey();
  const url = new URL("https://api.search.tinyfish.ai");
  url.searchParams.set("query", params.query);
  url.searchParams.set("location", params.location ?? "IN");
  url.searchParams.set("language", params.language ?? "en");
  if (params.after_date) {
    url.searchParams.set("after_date", params.after_date);
  }
  if (params.include_domains && params.include_domains.length > 0) {
    url.searchParams.set(
      "include_domains",
      params.include_domains.join(",").slice(0, 990)
    );
  }
  if (params.exclude_domains && params.exclude_domains.length > 0) {
    url.searchParams.set(
      "exclude_domains",
      params.exclude_domains.join(",").slice(0, 990)
    );
  }

  const res = await fetchWithRetry429(
    url.toString(),
    {
      method: "GET",
      headers: {
        "X-API-Key": apiKey,
      },
    },
    15_000
  );

  const data = (await res.json()) as TinySearchResponse;

  if (!loggedFirstSearch) {
    loggedFirstSearch = true;
    console.log(
      "[TinyFish Search] Raw response of first call:",
      JSON.stringify(data, null, 2).slice(0, 3000)
    );
  }

  return {
    ...data,
    results: Array.isArray(data.results) ? data.results : [],
  };
}

export async function fetchTinyFish(
  urls: string[]
): Promise<TinyFetchResponse> {
  if (urls.length === 0) {
    return { results: [], errors: [] };
  }
  const apiKey = getApiKey();

  const res = await fetchWithRetry429(
    "https://api.fetch.tinyfish.ai",
    {
      method: "POST",
      headers: {
        "X-API-Key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ urls: urls.slice(0, 10) }),
    },
    150_000
  );

  const data = (await res.json()) as Partial<TinyFetchResponse>;
  return {
    results: Array.isArray(data.results) ? data.results : [],
    errors: Array.isArray(data.errors) ? data.errors : [],
  };
}

// 30-minute in-memory page cache keyed by URL
const CACHE_TTL_MS = 30 * 60 * 1000;
const pageCache = new Map<
  string,
  { page: TinyFetchPage; expiresAt: number }
>();

export async function fetchTinyFishWithCache(
  urls: string[]
): Promise<TinyFetchResponse> {
  const uniqueUrls = Array.from(new Set(urls));
  const now = Date.now();
  const cachedPages: TinyFetchPage[] = [];
  const toFetch: string[] = [];

  for (const u of uniqueUrls) {
    const hit = pageCache.get(u);
    if (hit && hit.expiresAt > now) {
      cachedPages.push(hit.page);
    } else {
      if (hit) pageCache.delete(u);
      toFetch.push(u);
    }
  }

  if (cachedPages.length > 0) {
    console.log(
      `[TinyFish Fetch] Cache hit for ${cachedPages.length} URL(s); fetching ${toFetch.length} URL(s).`
    );
  }

  const batches: string[][] = [];
  for (let i = 0; i < toFetch.length; i += 10) {
    batches.push(toFetch.slice(i, i + 10));
  }

  const batchResponses = await Promise.all(
    batches.map(async (batch) => {
      try {
        return await fetchTinyFish(batch);
      } catch (err) {
        if (err instanceof TinyFishApiError && (err.status === 401 || err.status === 402 || err.status === 429)) {
          throw err;
        }
        // Treat unexpected single-batch failure as per-URL errors so pipeline doesn't crash
        return {
          results: [],
          errors: batch.map((u) => ({
            url: u,
            error: err instanceof Error ? err.message : "Fetch failed",
          })),
        } satisfies TinyFetchResponse;
      }
    })
  );

  const fetchedPages: TinyFetchPage[] = [];
  const errors: TinyFetchError[] = [];

  for (const resp of batchResponses) {
    for (const page of resp.results) {
      fetchedPages.push(page);
      const cacheKey = page.url || page.final_url;
      if (cacheKey) {
        pageCache.set(cacheKey, { page, expiresAt: Date.now() + CACHE_TTL_MS });
      }
    }
    for (const err of resp.errors) {
      errors.push(err);
    }
  }

  return {
    results: [...cachedPages, ...fetchedPages],
    errors,
  };
}
