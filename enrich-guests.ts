// One-shot script: fetches a one-line bio + portrait image for each unique
// guest in public/data/recommendations.json and writes the result to
// public/data/guests.json. Re-run any time new episodes are ingested —
// already-cached guests are skipped, so it only hits Wikipedia for new names.
//
// Usage:
//   npx tsx enrich-guests.ts            # add missing guests
//   npx tsx enrich-guests.ts --refresh  # re-fetch everyone (overwrite cache)

import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const RECS_PATH = path.join(__dirname, "public", "data", "recommendations.json");
const OUT_PATH  = path.join(__dirname, "public", "data", "guests.json");

const REFRESH = process.argv.includes("--refresh");

interface Enriched {
  name: string;          // canonical name from Wikipedia (may differ slightly)
  bio: string;           // first sentence of the Wikipedia summary
  imageUrl: string;      // upload.wikimedia.org thumbnail URL, "" if none
  source: string;        // wikipedia desktop URL, "" if none
}

function slug(s: string): string {
  return (s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    || "x";
}

// Take just the first sentence — Wikipedia "extract" can be a paragraph.
function firstSentence(text: string): string {
  if (!text) return "";
  // Split on period+space, but not inside common abbreviations.
  const m = text.match(/^[\s\S]*?[.!?](?=\s|$)/);
  return (m ? m[0] : text).trim();
}

async function fetchWikipedia(name: string): Promise<Enriched | null> {
  const encoded = encodeURIComponent(name.replace(/\s+/g, "_"));
  const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "longest-interview-recs/1.0 (https://longest-interview-recs.vercel.app)",
      "Accept": "application/json",
    },
  });
  if (!res.ok) return null;
  const data: any = await res.json();
  if (data.type === "disambiguation" || data.type === "no-extract") return null;

  return {
    name: data.title || name,
    bio: firstSentence(data.extract || ""),
    imageUrl: data.thumbnail?.source || data.originalimage?.source || "",
    source: data.content_urls?.desktop?.page || "",
  };
}

async function main() {
  const recs = JSON.parse(await fs.readFile(RECS_PATH, "utf-8"));
  const namesSet = new Set<string>();
  for (const ep of recs.episodes || []) {
    if (ep.guestName) namesSet.add(ep.guestName);
  }
  const names = [...namesSet].sort();

  let cache: Record<string, Enriched> = {};
  if (!REFRESH) {
    try {
      cache = JSON.parse(await fs.readFile(OUT_PATH, "utf-8"));
    } catch { /* fresh */ }
  }

  console.log(`${names.length} unique guests; ${Object.keys(cache).length} already cached.\n`);

  const out: Record<string, Enriched> = { ...cache };
  let added = 0, missing = 0, skipped = 0;

  for (const name of names) {
    const id = slug(name);
    if (out[id] && !REFRESH) {
      skipped++;
      continue;
    }
    process.stdout.write(`  ${name.padEnd(35)}`);
    try {
      const r = await fetchWikipedia(name);
      if (r) {
        out[id] = r;
        added++;
        console.log(r.imageUrl ? "✓ bio + image" : "✓ bio only   ");
      } else {
        missing++;
        console.log("— no Wikipedia entry");
      }
    } catch (err: any) {
      missing++;
      console.log(`✗ ${err.message ?? "error"}`);
    }
    // Be nice to Wikipedia.
    await new Promise(r => setTimeout(r, 250));
  }

  // Prune orphans: cached guests whose name no longer appears in any episode
  // (e.g. you purged every rec they made and dropped the episode too).
  const validIds = new Set(names.map((n) => slug(n)));
  const orphanIds = Object.keys(out).filter((id) => !validIds.has(id));
  let pruned = 0;
  if (orphanIds.length > 0) {
    console.log(`\nPruning ${orphanIds.length} orphan${orphanIds.length === 1 ? "" : "s"}:`);
    for (const id of orphanIds) {
      console.log(`  − ${out[id].name}`);
      delete out[id];
      pruned++;
    }
  }

  await fs.writeFile(OUT_PATH, JSON.stringify(out, null, 2));
  console.log(`\nWrote ${Object.keys(out).length} guests to public/data/guests.json`);
  console.log(`  added:   ${added}`);
  console.log(`  skipped: ${skipped} (already cached, use --refresh to re-fetch)`);
  console.log(`  missing: ${missing}`);
  if (pruned) console.log(`  pruned:  ${pruned} (orphaned)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
