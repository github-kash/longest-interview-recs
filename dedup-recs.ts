// One-shot script: collapses duplicate recommendations within each episode
// of public/data/recommendations.json. Same work extracted N times from one
// transcript becomes one entry — keeps the highest-confidence copy.
//
// Doesn't touch cross-episode dupes (those are real signal: different guests
// recommending the same work); the frontend already aggregates those at
// display time in src/lib/firestore.ts.
//
// Usage:
//   npx tsx dedup-recs.ts            # dedupes and writes the file
//   npx tsx dedup-recs.ts --dry-run  # report what would change, write nothing

import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RECS_PATH = path.join(__dirname, "public", "data", "recommendations.json");
const DRY_RUN = process.argv.includes("--dry-run");

function normTitle(t: string): string {
  return (t || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

async function main() {
  const data = JSON.parse(await fs.readFile(RECS_PATH, "utf-8"));

  let totalBefore = 0;
  let totalAfter  = 0;
  let episodesTouched = 0;
  const collapsed: Array<{ guest: string; title: string; from: number }> = [];

  for (const ep of data.episodes || []) {
    const recs = ep.recommendations || [];
    const before = recs.length;
    totalBefore += before;

    const groups = new Map<string, any[]>();
    for (const r of recs) {
      if (!r?.title) continue;
      const key = normTitle(r.title) + "||" + (r.mediaType || "");
      const arr = groups.get(key);
      if (arr) arr.push(r);
      else groups.set(key, [r]);
    }

    const deduped: any[] = [];
    for (const [, arr] of groups) {
      if (arr.length === 1) {
        deduped.push(arr[0]);
      } else {
        // Keep the highest-confidence one as canonical.
        arr.sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
        deduped.push(arr[0]);
        collapsed.push({ guest: ep.guestName || "?", title: arr[0].title, from: arr.length });
      }
    }

    totalAfter += deduped.length;
    if (deduped.length < before) {
      episodesTouched++;
      ep.recommendations = deduped;
    }
  }

  console.log(`Episodes:    ${(data.episodes || []).length}`);
  console.log(`Episodes touched: ${episodesTouched}`);
  console.log(`Recs before: ${totalBefore}`);
  console.log(`Recs after:  ${totalAfter}`);
  console.log(`Collapsed:   ${totalBefore - totalAfter}`);
  console.log();

  if (collapsed.length > 0) {
    console.log("Cases collapsed (sorted by duplicate count):");
    collapsed.sort((a, b) => b.from - a.from);
    for (const c of collapsed.slice(0, 50)) {
      console.log(`  ${c.guest.padEnd(22)}  "${c.title}"  ${c.from}× → 1`);
    }
    if (collapsed.length > 50) {
      console.log(`  …and ${collapsed.length - 50} more`);
    }
  }

  if (DRY_RUN) {
    console.log("\n(dry-run; no file written. Re-run without --dry-run to apply.)");
    return;
  }

  if (totalBefore === totalAfter) {
    console.log("\nNo dupes found — file unchanged.");
    return;
  }

  await fs.writeFile(RECS_PATH, JSON.stringify(data, null, 2));
  console.log(`\nWrote ${RECS_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
