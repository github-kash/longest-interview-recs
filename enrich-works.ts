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
const REFRESH_IMAGES = process.argv.includes("--refresh-images");
const UA = "longest-interview-recs/1.0 (https://longest-interview-recs.vercel.app)";

// Poster/cover art for rec cards. TMDB for film/tv (high-res; UI builds a
// srcset from posterPath); Wikipedia thumbnail for books (rendered native-size);
// null → monogram fallback. The KEY being ABSENT means "not yet processed";
// `null` means "processed, no image found" (so re-runs skip it).
type WorkImage =
  | { source: "tmdb"; tmdbId: number; tmdbType: "movie" | "tv"; posterPath: string }
  | { source: "tmdb-person"; tmdbId: number; profilePath: string }
  | { source: "wikipedia"; url: string; w: number; h: number }
  | { source: "itunes"; url: string; w: number; h: number }
  | null;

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
  image?: WorkImage;
  fetchedAt: string;
}

// Manual overrides keyed by workId (slug(title-mediaType)). Use when the
// auto-resolver picks the wrong page — e.g., "KBC" → "Kaun Banega Crorepati"
// instead of "KBC (TV channel)". Two forms:
//   "kbc-tv": "Kaun Banega Crorepati"
//   "tarang-harkay-other": { "annualViews": 1000, "note": "estimated" }
type OverrideValue = string | { wikiTitle?: string; annualViews?: number; note?: string; image?: { tmdbId?: number; tmdbPersonId?: number } | null };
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
  thumbnail?: { source: string; width: number; height: number };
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

// ── TMDB image lookup ──────────────────────────────────────────────────────
const TMDB_BASE = "https://api.themoviedb.org/3";

// Search TMDB by title and take the top (most popular) result that has a poster.
// No release year is available in the source data, so this is popularity-matched
// — wrong matches get corrected via works-overrides.json (`image.tmdbId`).
// NOTE: these THROW on network/HTTP failure (vs returning null for "no poster
// found"). The caller distinguishes the two: a genuine miss → image:null, a
// network error → leave the work unprocessed so a re-run retries it.
async function searchTmdb(title: string, mediaType: string, key: string): Promise<WorkImage> {
  const type = mediaType === "tv" ? "tv" : "movie";
  const res = await fetch(
    `${TMDB_BASE}/search/${type}?api_key=${key}&query=${encodeURIComponent(title)}&include_adult=false`,
    { headers: { Accept: "application/json" } }
  );
  if (!res.ok) throw new Error(`TMDB HTTP ${res.status}`);
  const data: any = await res.json();
  const hit = (data.results || []).find((r: any) => r.poster_path);
  return hit ? { source: "tmdb", tmdbId: hit.id, tmdbType: type, posterPath: hit.poster_path } : null;
}

// Override path: fetch a specific TMDB id's poster (when the popularity match was wrong).
async function tmdbPosterById(id: number, mediaType: string, key: string): Promise<WorkImage> {
  const type = mediaType === "tv" ? "tv" : "movie";
  const res = await fetch(`${TMDB_BASE}/${type}/${id}?api_key=${key}`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`TMDB HTTP ${res.status}`);
  const data: any = await res.json();
  return data.poster_path ? { source: "tmdb", tmdbId: id, tmdbType: type, posterPath: data.poster_path } : null;
}

// Wikipedia summary thumbnail (the page's lead image). Used for book covers and
// as the fallback headshot for people TMDB doesn't have.
async function wikiThumbImage(wikiTitle: string | null): Promise<WorkImage> {
  if (!wikiTitle) return null;
  const s = await getSummary(wikiTitle);
  const th = s?.thumbnail;
  return th?.source ? { source: "wikipedia", url: th.source, w: th.width, h: th.height } : null;
}

// ── Person detection + headshot (for "other" entries that are people) ───────
// Normalize a name/title for conservative equality (lowercase, strip diacritics
// + punctuation, drop a trailing "(disambiguator)", collapse whitespace).
function normName(s: string): string {
  return (s || "")
    .replace(/\(.*?\)/g, " ")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// Resolve a name-matched Wikipedia page for an "other" title (existing wikiTitle
// or a fresh search), then classify it via Wikidata P31 (instance of). The
// name-match guard rejects wrong-page hits like "Hollywood" → "Hollywood
// Smothers". Returns the page title (null when no name-matched page exists) and
// whether the subject is a human (Q5). THROWS on Wikidata network failure so the
// caller leaves the entry unprocessed for a retry.
async function classifyOther(title: string, wikiTitle: string | null): Promise<{ page: string | null; human: boolean }> {
  const page = wikiTitle || (await openSearchTop(title));
  if (!page) return { page: null, human: false };
  if (normName(page) !== normName(title)) return { page: null, human: false }; // name-match guard

  const ppUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=pageprops&ppprop=wikibase_item&redirects=1&format=json&titles=${encodeURIComponent(page)}`;
  const ppRes = await fetch(ppUrl, { headers: { "User-Agent": UA, Accept: "application/json" } });
  if (!ppRes.ok) throw new Error(`wiki pageprops HTTP ${ppRes.status}`);
  const pp: any = await ppRes.json();
  const qid = (Object.values(pp?.query?.pages || {})[0] as any)?.pageprops?.wikibase_item;
  if (!qid) return { page, human: false };

  const wdUrl = `https://www.wikidata.org/w/api.php?action=wbgetclaims&entity=${qid}&property=P31&format=json`;
  const wdRes = await fetch(wdUrl, { headers: { "User-Agent": UA, Accept: "application/json" } });
  if (!wdRes.ok) throw new Error(`wikidata HTTP ${wdRes.status}`);
  const wd: any = await wdRes.json();
  const human = (wd?.claims?.P31 || []).some((c: any) => c?.mainsnak?.datavalue?.value?.id === "Q5");
  return { page, human };
}

// TMDB person search → top result that has a headshot and a matching name.
async function searchTmdbPerson(name: string, key: string): Promise<WorkImage> {
  const res = await fetch(
    `${TMDB_BASE}/search/person?api_key=${key}&query=${encodeURIComponent(name)}&include_adult=false`,
    { headers: { Accept: "application/json" } }
  );
  if (!res.ok) throw new Error(`TMDB HTTP ${res.status}`);
  const data: any = await res.json();
  const hit = (data.results || []).find((r: any) => r.profile_path && normName(r.name) === normName(name));
  return hit ? { source: "tmdb-person", tmdbId: hit.id, profilePath: hit.profile_path } : null;
}

// Override path: a specific TMDB person id's headshot.
async function tmdbPersonById(id: number, key: string): Promise<WorkImage> {
  const res = await fetch(`${TMDB_BASE}/person/${id}?api_key=${key}`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`TMDB HTTP ${res.status}`);
  const data: any = await res.json();
  return data.profile_path ? { source: "tmdb-person", tmdbId: id, profilePath: data.profile_path } : null;
}

// Image for an "other" entry. A person → TMDB headshot → Wikipedia lead photo.
// A non-person with a name-matched Wikipedia page (place, institution, brand) →
// that page's lead image. Otherwise null (monogram). `tmdbKey` is null when TMDB
// is unreachable (people then fall straight to their Wikipedia photo). classifyOther
// THROWS on network failure (→ entry left pending); a TMDB headshot error degrades
// gracefully to the Wikipedia fallback.
async function resolveOtherImage(title: string, wikiTitle: string | null, tmdbKey: string | null): Promise<WorkImage> {
  const { page, human } = await classifyOther(title, wikiTitle);
  if (!page) return null; // no name-matched Wikipedia page → monogram
  if (human && tmdbKey) {
    try {
      const headshot = await searchTmdbPerson(title, tmdbKey);
      if (headshot) return headshot;
    } catch { /* fall through to Wikipedia lead image */ }
  }
  return await wikiThumbImage(page);
}

// Podcast cover art via the free iTunes Search API (no key). Conservative
// name-match on the collection name. Returns 600px square artwork or null.
async function itunesPodcastImage(title: string): Promise<WorkImage> {
  const res = await fetch(
    `https://itunes.apple.com/search?term=${encodeURIComponent(title)}&entity=podcast&limit=5`,
    { headers: { Accept: "application/json" } }
  );
  if (!res.ok) throw new Error(`iTunes HTTP ${res.status}`);
  const data: any = await res.json();
  const hit = (data.results || []).find(
    (r: any) => (r.artworkUrl600 || r.artworkUrl100) && normName(r.collectionName) === normName(title)
  );
  if (!hit) return null;
  const url = (hit.artworkUrl600 || hit.artworkUrl100).replace(/\/\d+x\d+bb\.(jpg|png)/, "/600x600bb.$1");
  return { source: "itunes", url, w: 600, h: 600 };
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
  // ── Image phase: poster/cover art for rec cards ───────────────────────────
  // TMDB for film/tv, Wikipedia thumbnail for books, null (→ monogram) for the
  // rest. Independent of the views/LLM phases above. Idempotent: only fills
  // works missing the `image` key (or every work with --refresh-images).
  const NO_IMAGES = process.argv.includes("--no-images");
  const tmdbKey = process.env.TMDB_API_KEY;
  const imgTargets = Object.values(out).filter((e) => REFRESH_IMAGES || !("image" in e));
  let imgTmdb = 0, imgWiki = 0, imgNone = 0, imgPending = 0;

  // Probe TMDB once. If the key is missing/invalid or api.themoviedb.org is
  // unreachable (e.g. a corporate proxy blocks it), we skip film/tv lookups and
  // leave those works UNPROCESSED (no `image` key) rather than timing out on all
  // ~190 and poisoning the cache with nulls. A re-run on a good network fills them.
  let tmdbOk = false;
  const needTmdb = imgTargets.some((e) => e.mediaType === "film" || e.mediaType === "tv" || e.mediaType === "other");
  if (!NO_IMAGES && tmdbKey && needTmdb) {
    try {
      const probe = await fetch(`${TMDB_BASE}/configuration?api_key=${tmdbKey}`, { headers: { Accept: "application/json" } });
      tmdbOk = probe.ok;
      if (!probe.ok) console.log(`⚠  TMDB key check failed (HTTP ${probe.status}) — film/TV posters left pending.`);
    } catch (err: any) {
      console.log(`⚠  TMDB unreachable (${err?.cause?.code || err?.code || "network error"}) — film/TV posters left pending.\n   Re-run \`npm run enrich:works\` from a network that can reach api.themoviedb.org.`);
    }
  }

  if (!NO_IMAGES && imgTargets.length > 0) {
    console.log(`\nResolving images for ${imgTargets.length} work${imgTargets.length === 1 ? "" : "s"}…\n`);
    for (const e of imgTargets) {
      const id = slug(`${e.title}-${e.mediaType}`);
      const ov = getOverride(overrides, id);
      process.stdout.write(`  [${e.mediaType.padEnd(7)}] ${e.title.slice(0, 38).padEnd(38)} `);

      // Explicit image override: force a TMDB poster id, a TMDB person id, or
      // the monogram with null.
      if (ov && typeof ov === "object" && "image" in ov) {
        if (ov.image && ov.image.tmdbPersonId != null) {
          if (!tmdbOk) { imgPending++; console.log("· TMDB unavailable — override pending"); continue; }
          try {
            e.image = await tmdbPersonById(ov.image.tmdbPersonId, tmdbKey!);
            if (e.image) { imgTmdb++; console.log(`✎ override person #${ov.image.tmdbPersonId}`); }
            else { imgNone++; console.log(`✎ override person #${ov.image.tmdbPersonId} (no headshot)`); }
          } catch { imgPending++; console.log("✗ TMDB error — pending"); continue; }
          await new Promise((r) => setTimeout(r, 250));
        } else if (ov.image && ov.image.tmdbId != null) {
          if (!tmdbOk) { imgPending++; console.log("· TMDB unavailable — override pending"); continue; }
          try {
            e.image = await tmdbPosterById(ov.image.tmdbId, e.mediaType, tmdbKey!);
            if (e.image) { imgTmdb++; console.log(`✎ override tmdb #${ov.image.tmdbId}`); }
            else { imgNone++; console.log(`✎ override tmdb #${ov.image.tmdbId} (no poster)`); }
          } catch { imgPending++; console.log("✗ TMDB error — pending"); continue; }
          await new Promise((r) => setTimeout(r, 250));
        } else {
          e.image = null; imgNone++; console.log("✎ override: monogram");
        }
        await fs.writeFile(OUT_PATH, JSON.stringify(out, null, 2));
        continue;
      }

      if (e.mediaType === "film" || e.mediaType === "tv") {
        if (!tmdbOk) { imgPending++; console.log(tmdbKey ? "· TMDB unavailable — pending" : "· TMDB key missing — pending"); continue; }
        try {
          e.image = await searchTmdb(e.title, e.mediaType, tmdbKey!);
          if (e.image && e.image.source === "tmdb") { imgTmdb++; console.log(`✓ tmdb ${e.image.posterPath}`); }
          else { imgNone++; console.log("— no TMDB poster"); }
        } catch { imgPending++; console.log("✗ TMDB error — pending"); continue; }
        await new Promise((r) => setTimeout(r, 250));
      } else if (e.mediaType === "book") {
        e.image = await wikiThumbImage(e.wikiTitle);
        if (e.image && e.image.source === "wikipedia") { imgWiki++; console.log(`✓ wiki cover ${e.image.w}×${e.image.h}`); }
        else { imgNone++; console.log("— no Wikipedia cover"); }
        await new Promise((r) => setTimeout(r, 200));
      } else if (e.mediaType === "other") {
        // People → headshot (TMDB → Wikipedia); other name-matched subjects
        // (places, institutions, brands) → Wikipedia lead image; else monogram.
        try {
          e.image = await resolveOtherImage(e.title, e.wikiTitle, tmdbOk ? tmdbKey! : null);
          if (e.image && e.image.source === "tmdb-person") { imgTmdb++; console.log(`✓ person tmdb ${e.image.profilePath}`); }
          else if (e.image && e.image.source === "wikipedia") { imgWiki++; console.log(`✓ wiki image ${e.image.w}×${e.image.h}`); }
          else { imgNone++; console.log("· monogram (no name-matched subject)"); }
        } catch { imgPending++; console.log("✗ other lookup error — pending"); continue; }
        await new Promise((r) => setTimeout(r, 200));
      } else if (e.mediaType === "podcast") {
        try {
          e.image = await itunesPodcastImage(e.title);
          if (e.image && e.image.source === "itunes") { imgWiki++; console.log(`✓ itunes art`); }
          else { imgNone++; console.log("· monogram (no iTunes match)"); }
        } catch { imgPending++; console.log("✗ iTunes error — pending"); continue; }
        await new Promise((r) => setTimeout(r, 200));
      } else {
        e.image = null; imgNone++; console.log("· monogram (no image source)"); // music
      }
      await fs.writeFile(OUT_PATH, JSON.stringify(out, null, 2));
    }
    await fs.writeFile(OUT_PATH, JSON.stringify(out, null, 2));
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
  if (imgTmdb || imgWiki || imgNone || imgPending) {
    console.log(`  Images — TMDB:      ${imgTmdb}`);
    console.log(`  Images — Wikipedia: ${imgWiki}`);
    console.log(`  Images — none/mono: ${imgNone}`);
    if (imgPending) console.log(`  Images — pending:   ${imgPending} (TMDB key missing/unreachable; re-run when connected)`);
  } else if (!NO_IMAGES && !tmdbKey) {
    console.log(`  Images: skipped — set TMDB_API_KEY to fetch film/TV posters.`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
