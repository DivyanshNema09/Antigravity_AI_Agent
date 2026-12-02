import dotenv from "dotenv";
import path from "path";
import { TRUSTED_SOURCES } from "../config/sources";
import { fetchTinyFish, TinyFishApiError } from "../lib/tinyfish";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
dotenv.config();

async function main() {
  if (!process.env.TINYFISH_API_KEY) {
    console.error("Missing TINYFISH_API_KEY in .env.local");
    process.exit(1);
  }

  console.log(`Testing ${TRUSTED_SOURCES.length} trusted sources with TinyFish Fetch...\n`);

  const urls = TRUSTED_SOURCES.map((s) => s.url);
  const batches: string[][] = [];
  for (let i = 0; i < urls.length; i += 10) {
    batches.push(urls.slice(i, i + 10));
  }

  const textByUrl = new Map<string, string>();
  const errorByUrl = new Map<string, string>();

  for (const batch of batches) {
    try {
      const res = await fetchTinyFish(batch);
      for (const page of res.results) {
        if (page.url) textByUrl.set(page.url, page.text ?? "");
        if (page.final_url) textByUrl.set(page.final_url, page.text ?? "");
      }
      for (const err of res.errors) {
        errorByUrl.set(err.url, err.error);
      }
    } catch (err) {
      const msg =
        err instanceof TinyFishApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Request failed";
      for (const u of batch) {
        errorByUrl.set(u, msg);
      }
    }
  }

  const rows = TRUSTED_SOURCES.map((src) => {
    const err = errorByUrl.get(src.url);
    const text = textByUrl.get(src.url) ?? "";
    const chars = text.length;
    const status = err || !textByUrl.has(src.url)
      ? "failed"
      : chars >= 500
        ? "ok"
        : "thin";

    const preview = err
      ? `ERR: ${err}`.slice(0, 120)
      : text.replace(/\s+/g, " ").trim().slice(0, 120);

    return {
      name: src.name,
      status,
      chars,
      preview,
    };
  });

  console.table(rows);
}

main().catch((err) => {
  console.error("Unexpected error:", err);
  process.exit(1);
});
