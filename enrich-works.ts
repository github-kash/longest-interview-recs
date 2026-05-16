// One-shot script: walks every unique (title, mediaType) recommendation, looks
// up its Wikipedia article, and fetches the last 12 months of pageviews.
// For works that aren't on Wikipedia at all, Gemini is asked to rate the
// obscurity on a 0-100 scale (anchored against household-name examples) so
// niche regional content still gets a meaningful position in the rankings.
// Output: public/data/works.json keyed by `slug(title-mediaType)`. The
// frontend uses these counts/scores to compute the per-guest obscurity index
// in src/lib/firestore.ts.
//
// Usage:
//   npx tsx enrich-works.ts             # Wikipedia + LLM-rate the unmatched
//   npx tsx enrich-works.ts --refresh   # re-fetch the Wikipedia layer
//   npx tsx enrich-works.ts --no-llm    # skip the LLM phase even if key is set

import "dotenv/config";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, Type } from "@google/genai";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const RECS_PATH      = path.join(__dirname, "public", "data", "recommendations.json");
const OUT_PATH       = path.join(__dirname, "public", "data", "works.json");
const OVERRIDES_PATH = path.join(__dirname, "public", "data", "works-overrides.json");

const REFRESH = process.argv.includes("--refresh");
const UA = "longest-interview-recs/1.0 (https://longest-interview-recs.vercel.app)";

interface Enriched {
  title: string;
  mediaType: string;
  wikiTitle: string | null;
  wikiUrl: string | null;
  annualViews: number | null;
  // For works without a Wikipedia entry: Gemini-rated obscurity on a 0-100
  // scale (100 = unknown, 0 = household name). Persisted so re-runs don't
  // re-call the API.
  llmScore: number | null;
  llmReason: string | null;
  fetchedAt: string;
}

// Manual overrides keyed by workId (slug(title-mediaType)). Use when the
// auto-resolver picks the wrong page — e.g., "KBC" → "Kaun Banega Crorepati"
// instead of "KBC (TV channel)". Two forms:
//   "kbc-tv": "Kaun Banega Crorepati"
//   "tarang-harkay-other": { "annualViews": 1000, "note": "estimated" }
type OverrideValue = string | { wikiTitle?: string; annualViews?: number; note?: string };
async function readOverrides(): Promise<Record<string, OverrideValue>> {
  try {
    return JSON.parse(await fs.readFile(OVERRIDES_PATH, "utf-8"));
  } catch {
    return {};
  }
}
function getOverride(overrides: Record<string, OverrideValue>, id: string) {
  const v = overrides[id];
  if (!v) return null;
  if (typeof v === "string") return { wikiTitle: v };
  return v;
}

// Same slug fn as src/lib/firestore.ts so IDs collide deterministically with
// the in-memory `workId` the frontend computes from the same inputs.
function slug(s: string): string {
  return (s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    || "x";
}

interface WikiSummary {
  type?: string;
  title?: string;
  content_urls?: { desktop?: { page?: string } };
}

async function getSummary(title: string): Promise<WikiSummary | null> {
  const encoded = encodeURIComponent(title.replace(/\s+/g, "_"));
  try {
    const res = await fetch(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`,
      { headers: { "User-Agent": UA, "Accept": "application/json" } }
    );
    if (!res.ok) return null;
    const data: any = await res.json();
    if (!data.title) return null;
    return data;
  } catch {
    return null;
  }
}

async function openSearchTop(query: string): Promise<string | null> {
  const url = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=1&namespace=0&format=json`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (!res.ok) return null;
    const data: any = await res.json();
    return Array.isArray(data) && data[1] && data[1][0] ? data[1][0] : null;
  } catch {
    return null;
  }
}

async function resolveWikiTitle(title: string, mediaType: string): Promise<WikiSummary | null> {
  // Try mediaType-suffixed candidates first to disambiguate (e.g. "Black Friday"
  // the film vs the holiday). The dataset skews heavily Indian, so also try
  // Indian-cinema disambiguators — Wikipedia uses "(Hindi film)", "(Tamil film)",
  // "(Indian TV series)" etc. for regional content, which a plain "(film)" miss.
  const candidates: string[] = [];
  if (mediaType === "film") {
    candidates.push(
      `${title} (film)`,
      `${title} (Indian film)`,
      `${title} (Hindi film)`,
      `${title} (Tamil film)`,
      `${title} (Telugu film)`,
      `${title} (Malayalam film)`,
    );
  } else if (mediaType === "book") {
    candidates.push(`${title} (novel)`, `${title} (book)`);
  } else if (mediaType === "tv") {
    candidates.push(
      `${title} (TV series)`,
      `${title} (Indian TV series)`,
      `${title} (Hindi TV series)`,
    );
  } else if (mediaType === "podcast") {
    candidates.push(`${title} (podcast)`);
  } else if (mediaType === "music") {
    candidates.push(`${title} (album)`, `${title} (song)`);
  }
  candidates.push(title);

  for (const cand of candidates) {
    const s = await getSummary(cand);
    if (!s) continue;
    if (s.type === "disambiguation") continue;
    return s;
  }

  // Opensearch fallback: try Indian-biased query first so e.g. "KBC" is more
  // likely to surface "Kaun Banega Crorepati" than the Kenyan TV channel.
  for (const q of [`${title} Indian ${mediaType}`, `${title} ${mediaType}`]) {
    const top = await openSearchTop(q);
    if (!top) continue;
    const s = await getSummary(top);
    if (s && s.type !== "disambiguation") return s;
  }
  return null;
}

function dateRange12mo(): { start: string; end: string } {
  // Range: first day of (this month - 12) → last day of (this month - 1).
  // Use local date components, not toISOString(), to avoid timezone shifts.
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), 0); // last day of previous month
  const start = new Date(end.getFullYear() - 1, end.getMonth() + 1, 1);
  const fmt = (d: Date) =>
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  return { start: fmt(start), end: fmt(end) };
}

async function getAnnualViews(wikiTitle: string): Promise<number | null> {
  const { start, end } = dateRange12mo();
  const enc = encodeURIComponent(wikiTitle.replace(/\s+/g, "_"));
  const url = `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/all-agents/${enc}/monthly/${start}/${end}`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (!res.ok) return null;
    const data: any = await res.json();
    if (!Array.isArray(data.items)) return null;
    return data.items.reduce((sum: number, item: any) => sum + (item.views || 0), 0);
  } catch {
    return null;
  }
}

async function rateWithLLM(
  ai: GoogleGenAI,
  title: string,
  mediaType: string,
  snippet: string
): Promise<{ score: number; reason: string } | { error: string }> {
  const prompt = `You're rating how obscure this ${mediaType} is on a 0-100 scale.

Anchor points:
- 0   = household name (Inception, Stranger Things, Harry Potter, Friends)
- 25  = well-known but not universal (The Catcher in the Rye, Goodfellas)
- 50  = recognized within a niche or single region (a popular regional Indian film, a cult-classic indie)
- 75  = appreciated only by enthusiasts (a 1970s arthouse film, a small-press novel)
- 100 = almost no public recognition; would draw a blank from most people anywhere

Title: ${title}
Type: ${mediaType}
${snippet ? `Mentioned in this context (from a podcast guest discussing it): "${snippet.slice(0, 400)}"` : ""}

Reply with JSON: { "score": number 0-100, "reason": "<= 15 word explanation, no preamble" }`;

  // Flash-lite has higher free-tier quotas than Flash and is plenty smart for
  // anchored 0–100 ratings. On 429 (quota exceeded), back off and retry once.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await ai.models.generateContent({
        model: "gemini-2.5-flash-lite",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              score:  { type: Type.NUMBER },
              reason: { type: Type.STRING },
            },
            required: ["score", "reason"],
          },
        },
      });
      const text = res.text || "";
      if (!text) return { error: "empty response" };
      const parsed = JSON.parse(text);
      const raw = Number(parsed.score);
      if (!Number.isFinite(raw)) return { error: "non-numeric score" };
      return {
        score: Math.max(0, Math.min(100, Math.round(raw))),
        reason: String(parsed.reason || "").slice(0, 200),
      };
    } catch (err: any) {
      const msg = err?.message || String(err);
      const isQuota = msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("quota");
      if (isQuota && attempt === 0) {
        process.stdout.write("(429, backing off 30s) ");
        await new Promise(r => setTimeout(r, 30_000));
        continue;
      }
      return { error: isQuota ? "quota exceeded — try again later or set up billing" : msg.slice(0, 80) };
    }
  }
  return { error: "unknown" };
}

async function main() {
  const recs = JSON.parse(await fs.readFile(RECS_PATH, "utf-8"));

  const seen = new Set<string>();
  const works: Array<{ title: string; mediaType: string; id: string; snippet: string }> = [];
  for (const ep of recs.episodes || []) {
    for (const r of ep.recommendations || []) {
      if (!r?.title) continue;
      const id = slug(`${r.title}-${r.mediaType || "other"}`);
      if (seen.has(id)) continue;
      seen.add(id);
      works.push({
        title: r.title,
        mediaType: r.mediaType || "other",
        id,
        snippet: r.evidenceSnippet || "",
      });
    }
  }
  works.sort((a, b) => a.title.localeCompare(b.title));

  let cache: Record<string, Enriched> = {};
  if (!REFRESH) {
    try {
      cache = JSON.parse(await fs.readFile(OUT_PATH, "utf-8"));
    } catch { /* fresh */ }
  }

  const overrides = await readOverrides();
  const overrideCount = Object.keys(overrides).length;

  console.log(`${works.length} unique works; ${Object.keys(cache).length} cached; ${overrideCount} manual overrides.\n`);

  const out: Record<string, Enriched> = { ...cache };
  let added = 0, missing = 0, skipped = 0, overridden = 0;
  const now = new Date().toISOString();

  for (const w of works) {
    const override = getOverride(overrides, w.id);
    const cached = out[w.id];

    // Cache hit: skip unless --refresh, or unless an override changed since.
    if (cached && !REFRESH) {
      const overrideMatches = !override
        || (override.wikiTitle === cached.wikiTitle && override.annualViews == null);
      if (overrideMatches) {
        skipped++;
        continue;
      }
    }

    process.stdout.write(`  [${w.mediaType.padEnd(7)}] ${w.title.slice(0, 38).padEnd(38)} `);
    try {
      // Preserve any existing LLM score across re-fetches.
      const llmScore  = cached?.llmScore  ?? null;
      const llmReason = cached?.llmReason ?? null;

      // If override has annualViews directly, skip Wikipedia entirely.
      if (override?.annualViews != null) {
        out[w.id] = {
          title: w.title,
          mediaType: w.mediaType,
          wikiTitle: override.wikiTitle ?? null,
          wikiUrl: override.wikiTitle
            ? `https://en.wikipedia.org/wiki/${encodeURIComponent(override.wikiTitle.replace(/\s+/g, "_"))}`
            : null,
          annualViews: override.annualViews,
          llmScore,
          llmReason,
          fetchedAt: now,
        };
        overridden++;
        console.log(`✎ override: ${(override.wikiTitle || "—").slice(0, 28).padEnd(28)} ${override.annualViews.toLocaleString().padStart(10)} views/yr`);
        continue;
      }

      // Otherwise, resolve via override.wikiTitle if present, else auto.
      const summary = override?.wikiTitle
        ? await getSummary(override.wikiTitle)
        : await resolveWikiTitle(w.title, w.mediaType);

      if (!summary || !summary.title) {
        out[w.id] = {
          title: w.title,
          mediaType: w.mediaType,
          wikiTitle: null,
          wikiUrl: null,
          annualViews: null,
          llmScore,
          llmReason,
          fetchedAt: now,
        };
        missing++;
        console.log("— no Wikipedia entry");
      } else {
        await new Promise(r => setTimeout(r, 200));
        const views = await getAnnualViews(summary.title);
        out[w.id] = {
          title: w.title,
          mediaType: w.mediaType,
          wikiTitle: summary.title,
          wikiUrl: summary.content_urls?.desktop?.page || null,
          annualViews: views,
          llmScore,
          llmReason,
          fetchedAt: now,
        };
        added++;
        const v = views == null ? "?" : views.toLocaleString();
        console.log(`✓ ${(summary.title || "").slice(0, 28).padEnd(28)} ${v.padStart(10)} views/yr`);
      }
    } catch (err: any) {
      missing++;
      console.log(`✗ ${err.message ?? "error"}`);
    }
    await new Promise(r => setTimeout(r, 250));
  }

  // Prune orphans: cached entries whose recommendation no longer exists in
  // recommendations.json (because the user purged it from the source). Keeps
  // works.json from accumulating dead entries that waste an LLM call quota
  // on every re-run.
  const validIds = new Set(works.map((w) => w.id));
  const orphanIds = Object.keys(out).filter((id) => !validIds.has(id));
  if (orphanIds.length > 0) {
    console.log(`\nPruning ${orphanIds.length} orphan${orphanIds.length === 1 ? "" : "s"} (recommendation deleted from source):`);
    for (const id of orphanIds) {
      console.log(`  − ${out[id].title} (${out[id].mediaType})`);
      delete out[id];
    }
  }

  // Save Wikipedia phase results to disk now so we don't lose them if the
  // LLM phase blows up (e.g. quota exhaustion mid-loop).
  await fs.writeFile(OUT_PATH, JSON.stringify(out, null, 2));

  // ── LLM phase: rate works without a Wikipedia entry ───────────────────────
  const NO_LLM = process.argv.includes("--no-llm");
  const apiKey = process.env.GEMINI_API_KEY;
  const targets = Object.values(out).filter(
    (e) => (e.annualViews == null || e.annualViews === 0) && e.llmScore == null
  );

  let llmAdded = 0, llmFailed = 0, quotaHit = false;
  if (targets.length === 0) {
    // nothing to do
  } else if (NO_LLM) {
    console.log(`\nSkipping LLM rating for ${targets.length} unmatched works (--no-llm).`);
  } else if (!apiKey) {
    console.log(
      `\n⚠ ${targets.length} works without Wikipedia entries are unrated.\n` +
      `  Set GEMINI_API_KEY in .env (or pass --no-llm to silence this) and re-run\n` +
      `  to score them via Gemini's anchored 0–100 obscurity scale.`
    );
  } else {
    console.log(`\nRating ${targets.length} unmatched works via Gemini (flash-lite)…\n`);
    const ai = new GoogleGenAI({ apiKey });
    const snippetById = new Map<string, string>();
    for (const w of works) snippetById.set(w.id, w.snippet);

    // Flash-lite free-tier RPM = 30. 2.5s/call = 24 RPM, well under cap.
    const DELAY_MS = 2500;

    for (const e of targets) {
      const id = slug(`${e.title}-${e.mediaType}`);
      const snippet = snippetById.get(id) || "";
      process.stdout.write(`  [${e.mediaType.padEnd(7)}] ${e.title.slice(0, 38).padEnd(38)} `);
      const result = await rateWithLLM(ai, e.title, e.mediaType, snippet);
      if ("score" in result) {
        e.llmScore = result.score;
        e.llmReason = result.reason;
        e.fetchedAt = new Date().toISOString();
        llmAdded++;
        console.log(`✓ ${String(result.score).padStart(3)}/100  ${result.reason.slice(0, 50)}`);
        // Persist after every success so progress survives quota exhaustion or Ctrl-C.
        await fs.writeFile(OUT_PATH, JSON.stringify(out, null, 2));
      } else {
        llmFailed++;
        console.log(`✗ ${result.error}`);
        // If the *daily* quota is hit (not just RPM), every remaining call
        // will fail too. Bail out of the loop instead of burning ~5 minutes
        // sending 78 doomed requests.
        if (result.error.includes("quota")) {
          quotaHit = true;
          console.log("\n⚠  Daily quota exhausted. Stopping LLM phase. Re-run after the quota resets (UTC midnight) to pick up where we left off.");
          break;
        }
      }
      await new Promise(r => setTimeout(r, DELAY_MS));
    }
  }
  console.log(`\nWrote ${Object.keys(out).length} works to public/data/works.json`);
  console.log(`  Wikipedia added:    ${added}`);
  console.log(`  Wikipedia overridden: ${overridden}`);
  console.log(`  Wikipedia skipped:  ${skipped} (cached; use --refresh to re-fetch)`);
  console.log(`  Wikipedia missing:  ${missing} (no Wikipedia hit)`);
  if (llmAdded || llmFailed) {
    console.log(`  LLM-rated added:    ${llmAdded}`);
    if (llmFailed) console.log(`  LLM-rated failed:   ${llmFailed}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
