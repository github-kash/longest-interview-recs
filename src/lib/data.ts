// Backed by /data/recommendations.json (file name kept for backwards-compat
// with existing imports — Firestore reads were dropped in favor of static JSON
// served by Vite/Vercel). Admin writes (delete, mark reviewed) are no-ops here;
// owner curates by editing public/data/recommendations.json + redeploying.

export interface Mention {
  id: string;
  workId: string;
  guestId: string;
  episodeId: string;
  confidence: number;
  evidenceSnippet: string;
  isReviewed: boolean;
  work?: any;
  guest?: any;
  episode?: any;
  // Populated only on the deduped Explore feed (`getMentionsNormalized`),
  // when more than one guest/episode mentions the same work. The primary
  // (highest-confidence) source remains in `guest`/`episode`/`evidenceSnippet`.
  additionalSources?: Array<{
    guest?: any;
    episode?: any;
    evidenceSnippet: string;
    confidence: number;
  }>;
}

// Poster/cover art resolved by enrich-works.ts (see public/data/works.json):
// TMDB posters for film/tv, TMDB headshots for people in "other", Wikipedia
// thumbnail for books (and for people TMDB doesn't know), null → monogram.
export type WorkImage =
  | { source: "tmdb"; tmdbId: number; tmdbType: "movie" | "tv"; posterPath: string }
  | { source: "tmdb-person"; tmdbId: number; profilePath: string }
  | { source: "wikipedia"; url: string; w: number; h: number }
  | { source: "itunes"; url: string; w: number; h: number }
  | null;

interface Work { id: string; title: string; mediaType: string; creator: string; image?: WorkImage; }
interface Guest { id: string; name: string; bio: string; imageUrl: string; source?: string; }
interface Episode { id: string; youtubeId: string; title: string; publishedAt: string; }

interface GuestEnrichment {
  name: string;
  bio: string;
  imageUrl: string;
  source: string;
}

interface WorkEnrichment {
  title: string;
  mediaType: string;
  wikiTitle: string | null;
  wikiUrl: string | null;
  annualViews: number | null;
  // Gemini-rated 0-100 obscurity for works without a Wikipedia entry; null
  // when the work was scored from Wikipedia views or hasn't been rated yet.
  llmScore?: number | null;
  llmReason?: string | null;
  image?: WorkImage;
  fetchedAt: string;
}

interface RawData {
  episodes: Array<{
    id: string;
    videoId: string;
    title: string;
    guestName: string;
    publishedAt: string;
    recommendations: Array<{
      title: string;
      mediaType: string;
      relationType: string;
      evidenceSnippet: string;
      confidence: number;
    }>;
  }>;
}

interface NormalizedData {
  works: Map<string, Work>;
  guests: Map<string, Guest>;
  episodes: Map<string, Episode>;
  mentions: Mention[];
  workEnrichment: Map<string, WorkEnrichment>;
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

// Used for dedupe matching only — strips everything but alphanumerics so that
// "Pieces of a Woman" and "Pieces of A Woman" / "pieces-of-a-woman" all collide.
function normTitle(t: string): string {
  return (t || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

let cache: NormalizedData | null = null;
let cachePromise: Promise<NormalizedData> | null = null;

async function loadData(): Promise<NormalizedData> {
  if (cache) return cache;
  if (cachePromise) return cachePromise;

  cachePromise = (async () => {
    try {
      const [recsRes, enrichRes, worksRes] = await Promise.all([
        fetch("/data/recommendations.json", { cache: "no-cache" }),
        fetch("/data/guests.json", { cache: "no-cache" }).catch(() => null),
        fetch("/data/works.json", { cache: "no-cache" }).catch(() => null),
      ]);
      if (!recsRes.ok) throw new Error(`HTTP ${recsRes.status}`);
      const raw: RawData = await recsRes.json();
      const enrichment: Record<string, GuestEnrichment> =
        enrichRes && enrichRes.ok ? await enrichRes.json() : {};
      const worksEnrichmentRaw: Record<string, WorkEnrichment> =
        worksRes && worksRes.ok ? await worksRes.json() : {};

      const works = new Map<string, Work>();
      const guests = new Map<string, Guest>();
      const episodes = new Map<string, Episode>();
      const mentions: Mention[] = [];
      const workEnrichment = new Map<string, WorkEnrichment>(Object.entries(worksEnrichmentRaw));

      for (const ep of raw.episodes || []) {
        const episodeId = ep.id;
        episodes.set(episodeId, {
          id: episodeId,
          youtubeId: ep.videoId,
          title: ep.title || "",
          publishedAt: ep.publishedAt || "",
        });

        const guestId = slug(ep.guestName);
        if (!guests.has(guestId)) {
          const e = enrichment[guestId];
          guests.set(guestId, {
            id: guestId,
            name: ep.guestName,
            bio: e?.bio || "",
            imageUrl: e?.imageUrl || "",
            source: e?.source || "",
          });
        }

        (ep.recommendations || []).forEach((r, i) => {
          const workId = slug(`${r.title}-${r.mediaType}`);
          if (!works.has(workId)) {
            works.set(workId, { id: workId, title: r.title, mediaType: r.mediaType, creator: "" });
          }
          mentions.push({
            id: `${episodeId}-${i}`,
            workId,
            guestId,
            episodeId,
            confidence: r.confidence ?? 0,
            evidenceSnippet: r.evidenceSnippet || "",
            isReviewed: true,
          });
        });
      }

      mentions.sort((a, b) => b.confidence - a.confidence);

      cache = { works, guests, episodes, mentions, workEnrichment };
      return cache;
    } catch (e) {
      console.error("Failed to load recommendations.json:", e);
      const empty: NormalizedData = {
        works: new Map(),
        guests: new Map(),
        episodes: new Map(),
        mentions: [],
        workEnrichment: new Map(),
      };
      cache = empty;
      return empty;
    }
  })();

  return cachePromise;
}

function hydrate(m: Mention, data: NormalizedData): Mention {
  const work = data.works.get(m.workId);
  // Fold the work's poster/cover (from works.json) onto the work the cards see.
  // Without this, enrichment never reaches the UI — only id/title/mediaType do.
  const enriched = work ? { ...work, image: data.workEnrichment.get(m.workId)?.image ?? null } : work;
  return {
    ...m,
    work: enriched,
    guest: data.guests.get(m.guestId),
    episode: data.episodes.get(m.episodeId),
  };
}

export async function getMentionsNormalized(): Promise<Mention[]> {
  const data = await loadData();

  // Dedupe across guests/episodes by (normalized title + media type).
  // The highest-confidence mention wins as the "primary"; the rest become
  // `additionalSources` on that primary so the UI can show "Recommended by
  // Naval Ravikant + 2 others" without rendering three near-identical cards.
  const groups = new Map<string, Mention[]>();
  for (const m of data.mentions) {
    const work = data.works.get(m.workId);
    if (!work) continue;
    const key = normTitle(work.title) + "||" + (work.mediaType || "");
    const arr = groups.get(key);
    if (arr) arr.push(m);
    else groups.set(key, [m]);
  }

  const result: Mention[] = [];
  for (const arr of groups.values()) {
    arr.sort((a, b) => b.confidence - a.confidence);
    const primary = hydrate(arr[0], data);
    // Track (guestId|episodeId) combos so same-guest-same-episode dupes (e.g.
    // same rec extracted twice from one transcript) collapse into one source.
    const seen = new Set<string>([`${arr[0].guestId}|${arr[0].episodeId}`]);
    const additional: NonNullable<Mention["additionalSources"]> = [];
    for (const m of arr.slice(1)) {
      const key = `${m.guestId}|${m.episodeId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      additional.push({
        guest: data.guests.get(m.guestId),
        episode: data.episodes.get(m.episodeId),
        evidenceSnippet: m.evidenceSnippet,
        confidence: m.confidence,
      });
    }
    if (additional.length > 0) primary.additionalSources = additional;
    result.push(primary);
  }

  result.sort((a, b) => b.confidence - a.confidence);
  return result;
}

export async function getGuests() {
  const data = await loadData();
  return [...data.guests.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function getGuestWithMentions(guestId: string) {
  const data = await loadData();
  const guest = data.guests.get(guestId);
  if (!guest) return null;
  const guestMentions = data.mentions
    .filter((m) => m.guestId === guestId)
    .map((m) => hydrate(m, data));

  // Unique episodes featuring this guest, newest first
  const seen = new Set<string>();
  const episodes: Episode[] = [];
  for (const m of guestMentions) {
    if (!seen.has(m.episodeId)) {
      seen.add(m.episodeId);
      const ep = data.episodes.get(m.episodeId);
      if (ep) episodes.push(ep);
    }
  }
  episodes.sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""));

  return { ...guest, mentions: guestMentions, episodes };
}

// ── Obscurity Index ──────────────────────────────────────────────────────────
// Computes per-work and per-guest "obscurity" using Wikipedia annual pageviews
// as a popularity proxy. Lower views → higher score (0..100). Works that don't
// even have a Wikipedia entry score 100 (the strongest obscurity signal we
// can get without paid APIs).

export interface InsightsRec {
  workId: string;
  work: any;
  score: number;
  views: number | null;
  wikiUrl: string | null;
  source: "wikipedia" | "llm" | "none";
  llmReason?: string | null;
  recommenders: Array<{ id: string; name: string }>;
}

export interface InsightsGuest {
  guest: Guest;
  score: number;
  recCount: number;
  matchedCount: number;
  mostObscurePick: { title: string; mediaType: string; score: number } | null;
  mostMainstreamPick: { title: string; mediaType: string; score: number } | null;
}

export interface InsightsStripRec {
  workId: string;
  title: string;
  mediaType: string;
  score: number;
  source: "wikipedia" | "llm" | "none";
  wikiUrl: string | null;
  views: number | null;
}

export interface InsightsGuestStrip {
  guest: Guest;
  avg: number;
  recs: InsightsStripRec[];
}

export interface Insights {
  guestRanking: InsightsGuest[];
  topObscure: InsightsRec[];
  topMainstream: InsightsRec[];
  guestStrips: InsightsGuestStrip[];
  asOf: string | null;
  unmatched: number;
  totalWorks: number;
}

// Media types included in obscurity scoring. "other" in this dataset is mostly
// people (actors/comedians as people, not works), so excluding it keeps the
// signal clean. Podcasts/music are too sparse to score reliably here.
const SCORED_MEDIA_TYPES = new Set(["film", "tv", "book"]);

function viewsToScore(views: number): number {
  // Annual pageviews typically span 10^3 (very niche) to 10^7 (mainstream).
  // log10 maps that to 3..7 → normalize to 0..1 popularity → invert for obscurity.
  const p = Math.max(0, Math.min(1, (Math.log10(views) - 3) / 4));
  return Math.round((1 - p) * 100);
}

function scoreEnrichment(
  e: WorkEnrichment | undefined
): { score: number; source: "wikipedia" | "llm" | "none" } {
  if (e?.annualViews != null && e.annualViews > 0) {
    return { score: viewsToScore(e.annualViews), source: "wikipedia" };
  }
  if (e?.llmScore != null) {
    return { score: e.llmScore, source: "llm" };
  }
  return { score: 100, source: "none" };
}

export async function getInsights(): Promise<Insights> {
  const data = await loadData();

  // Per-work score table.
  const workScore = new Map<string, {
    score: number;
    views: number | null;
    wikiUrl: string | null;
    source: "wikipedia" | "llm" | "none";
    llmReason: string | null;
  }>();
  for (const [workId] of data.works) {
    const e = data.workEnrichment.get(workId);
    const { score, source } = scoreEnrichment(e);
    workScore.set(workId, {
      score,
      views: e?.annualViews ?? null,
      wikiUrl: e?.wikiUrl ?? null,
      source,
      llmReason: e?.llmReason ?? null,
    });
  }

  // Build (workId → guest list) and (guestId → distinct workIds), restricted
  // to mediaTypes we actually score (film/tv/book). Podcasts, music, and the
  // "other" bucket (mostly people) get excluded so noisy categories don't drag
  // the per-guest averages or pollute the chart.
  const workToGuests = new Map<string, Map<string, Guest>>();
  const guestToWorks = new Map<string, Set<string>>();
  for (const m of data.mentions) {
    const work = data.works.get(m.workId);
    if (!work || !SCORED_MEDIA_TYPES.has(work.mediaType)) continue;
    if (!guestToWorks.has(m.guestId)) guestToWorks.set(m.guestId, new Set());
    guestToWorks.get(m.guestId)!.add(m.workId);
    if (!workToGuests.has(m.workId)) workToGuests.set(m.workId, new Map());
    const g = data.guests.get(m.guestId);
    if (g) workToGuests.get(m.workId)!.set(g.id, g);
  }

  // Per-guest aggregations.
  const guestRanking: InsightsGuest[] = [];
  for (const [guestId, workIds] of guestToWorks) {
    const guest = data.guests.get(guestId);
    if (!guest) continue;
    const items = [...workIds]
      .map((wid) => {
        const w = data.works.get(wid);
        const s = workScore.get(wid);
        return w && s ? { work: w, score: s.score, hasViews: s.views != null } : null;
      })
      .filter(Boolean) as Array<{ work: Work; score: number; hasViews: boolean }>;
    if (items.length === 0) continue;
    const avg = items.reduce((sum, x) => sum + x.score, 0) / items.length;
    const sortedDesc = [...items].sort((a, b) => b.score - a.score);
    const matchedAsc = items.filter((x) => x.hasViews).sort((a, b) => a.score - b.score);
    guestRanking.push({
      guest,
      score: Math.round(avg * 10) / 10,
      recCount: items.length,
      matchedCount: items.filter((x) => x.hasViews).length,
      mostObscurePick: sortedDesc[0]
        ? { title: sortedDesc[0].work.title, mediaType: sortedDesc[0].work.mediaType, score: sortedDesc[0].score }
        : null,
      mostMainstreamPick: matchedAsc[0]
        ? { title: matchedAsc[0].work.title, mediaType: matchedAsc[0].work.mediaType, score: matchedAsc[0].score }
        : null,
    });
  }
  guestRanking.sort((a, b) => b.score - a.score);

  // Per-guest strip data for the chart: every scored rec for the guest, sorted
  // most-obscure first so each strip reads as a fingerprint curve.
  const guestStrips: InsightsGuestStrip[] = guestRanking.map((g) => {
    const recs = [...(guestToWorks.get(g.guest.id) || [])]
      .map((wid) => {
        const w = data.works.get(wid);
        const s = workScore.get(wid);
        if (!w || !s) return null;
        return {
          workId: wid,
          title: w.title,
          mediaType: w.mediaType,
          score: s.score,
          source: s.source,
          wikiUrl: s.wikiUrl,
          views: s.views,
        } as InsightsStripRec;
      })
      .filter(Boolean) as InsightsStripRec[];
    recs.sort((a, b) => b.score - a.score);
    return { guest: g.guest, avg: g.score, recs };
  });

  // Per-rec list. Include works that have either a Wikipedia view count or an
  // LLM rating; drop only the truly unscored ones (no Wikipedia entry, no
  // LLM rating yet — they'd all sit at 100 and drown the "most obscure" list).
  const scored: InsightsRec[] = [];
  let unmatchedCount = 0;
  for (const [workId, work] of data.works) {
    if (!SCORED_MEDIA_TYPES.has(work.mediaType)) continue;
    const s = workScore.get(workId);
    if (!s) continue;
    if (s.source === "none") {
      unmatchedCount++;
      continue;
    }
    scored.push({
      workId,
      work,
      score: s.score,
      views: s.views,
      wikiUrl: s.wikiUrl,
      source: s.source,
      llmReason: s.llmReason,
      recommenders: [...(workToGuests.get(workId)?.values() || [])].map((g) => ({ id: g.id, name: g.name })),
    });
  }
  const topObscure    = [...scored].sort((a, b) => b.score - a.score).slice(0, 15);
  const topMainstream = [...scored].sort((a, b) => a.score - b.score).slice(0, 15);

  let asOf: string | null = null;
  for (const e of data.workEnrichment.values()) {
    if (!asOf || e.fetchedAt > asOf) asOf = e.fetchedAt;
  }

  return {
    guestRanking,
    topObscure,
    topMainstream,
    guestStrips,
    asOf,
    unmatched: unmatchedCount,
    totalWorks: data.works.size,
  };
}
