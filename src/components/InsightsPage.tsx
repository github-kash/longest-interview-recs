import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getInsights, type Insights, type InsightsGuestStrip, type InsightsRec } from "../lib/firestore";
import { motion } from "motion/react";
import { ExternalLink } from "lucide-react";

const formatViews = (n: number | null): string => {
  if (n == null) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return String(n);
};

// Wikipedia link if we have one; otherwise fall back to Google search.
function linkFor(title: string, mediaType: string, wikiUrl: string | null): string {
  if (wikiUrl) return wikiUrl;
  return `https://www.google.com/search?q=${encodeURIComponent(`${title} ${mediaType}`)}`;
}

function HeroSkeleton() {
  return (
    <div className="mb-12 animate-pulse">
      <div className="h-3 bg-rule-soft rounded w-32 mb-4" />
      <div className="h-16 bg-rule-soft rounded w-3/4 mb-3" />
      <div className="h-5 bg-rule-soft rounded w-1/2" />
    </div>
  );
}

function ChartSkeleton() {
  return (
    <section className="mb-16 animate-pulse">
      <div className="h-8 bg-rule-soft rounded w-2/3 sm:w-1/3 mb-3" />
      <div className="h-4 bg-rule-soft rounded w-3/4 mb-8" />
      <div className="h-32 bg-rule-soft rounded-sm w-full mb-6" />
      <div className="grid grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-2">
            <div className="h-3 bg-rule-soft rounded w-3/4 mx-auto" />
            <div className="h-8 bg-rule-soft rounded w-1/2 mx-auto" />
          </div>
        ))}
      </div>
    </section>
  );
}

function RecRowSkeleton() {
  return (
    <div className="py-4 border-b border-rule animate-pulse flex items-start gap-4">
      <div className="h-7 w-12 bg-rule-soft rounded shrink-0" />
      <div className="flex-grow space-y-2">
        <div className="h-5 bg-rule-soft rounded w-3/4" />
        <div className="h-3 bg-rule-soft rounded w-1/3" />
      </div>
    </div>
  );
}

export default function InsightsPage() {
  const [insights, setInsights] = useState<Insights | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getInsights().then((data) => {
      setInsights(data);
      setLoading(false);
    });
  }, []);

  return (
    <div className="max-w-6xl mx-auto px-5 sm:px-8 pt-8 sm:pt-16">
      {/* Hero */}
      {loading ? (
        <HeroSkeleton />
      ) : (
        <header className="mb-12 sm:mb-16">
          <p className="text-[11px] uppercase tracking-[0.28em] text-ink-faint mb-4">
            The Longest Interview · Index
          </p>
          <h1 className="font-serif text-5xl sm:text-6xl lg:text-7xl leading-[0.95] text-ink mb-4 tracking-tight">
            <span className="italic">The Obscurity Index.</span>
          </h1>
          <p className="text-base sm:text-lg text-ink-muted max-w-2xl leading-relaxed">
            Lower Wikipedia traffic = higher obscurity. Guests ranked by the average
            reach of the films, TV shows, and books they recommend.
          </p>
        </header>
      )}

      {/* Combined obscurity chart with per-guest clusters and avg below */}
      {loading ? (
        <ChartSkeleton />
      ) : insights && insights.guestStrips.length > 0 ? (
        <ObscurityChart strips={insights.guestStrips} />
      ) : null}

      {/* Top obscure + Top mainstream */}
      <section className="mb-16 grid grid-cols-1 md:grid-cols-2 gap-10 sm:gap-12">
        <div>
          <h2 className="font-serif text-2xl sm:text-3xl text-ink mb-6">
            <span className="italic">Most obscure picks</span>
          </h2>
          <div className="border-t border-rule">
            {loading
              ? Array.from({ length: 5 }).map((_, i) => <RecRowSkeleton key={i} />)
              : insights?.topObscure.map((rec) => <RecRow key={rec.workId} rec={rec} />)}
          </div>
        </div>

        <div>
          <h2 className="font-serif text-2xl sm:text-3xl text-ink mb-6">
            <span className="italic">Most mainstream picks</span>
          </h2>
          <div className="border-t border-rule">
            {loading
              ? Array.from({ length: 5 }).map((_, i) => <RecRowSkeleton key={i} />)
              : insights?.topMainstream.map((rec) => <RecRow key={rec.workId} rec={rec} />)}
          </div>
        </div>
      </section>

      {/* Methodology */}
      <section className="mb-12 pt-8 border-t border-rule">
        <h2 className="text-[11px] uppercase tracking-[0.28em] text-ink-faint mb-4">
          About this score
        </h2>
        <div className="font-serif italic text-base sm:text-lg text-ink-muted leading-relaxed max-w-3xl">
          <p>
            For most picks the score comes from the work's{" "}
            <a
              href="https://en.wikipedia.org/wiki/Wikipedia:Pageview_statistics"
              target="_blank"
              rel="noopener noreferrer"
              className="text-ink hover:text-accent underline-offset-4 hover:underline transition-colors"
            >
              English Wikipedia annual pageviews
            </a>
            : about 10K views/year reads as very obscure (90+); about 10M views/year is a
            household name (under 20). For works without a Wikipedia entry — typically
            regional Indian films, niche books, or specialty podcasts — Gemini rates the
            obscurity 0–100 against an anchored scale (Inception = 0, a 1970s arthouse film
            ≈ 75). Those rows are marked "AI-rated".
            {insights && insights.unmatched > 0 && (
              <> {insights.unmatched} pick{insights.unmatched === 1 ? " is" : "s are"} still
              unscored and treated as max obscurity in the per-guest averages.</>
            )}
          </p>
          <p className="mt-3">
            Only films, TV shows, and books count toward the score — podcasts, music,
            and people-shaped picks (favorite comedians, actors) are too sparse or
            too noisy to rate the same way.
          </p>
          <p className="mt-3">
            English Wikipedia underweights non-English films, books, and creators, so an
            Indian indie picture can score more obscure than it deserves. Treat the rankings
            as a fun pointer, not a verdict.
          </p>
          {insights?.asOf && (
            <p className="mt-4 text-xs uppercase tracking-[0.22em] text-ink-faint not-italic">
              Updated{" "}
              {new Date(insights.asOf).toLocaleDateString("en-US", {
                month: "short",
                year: "numeric",
              })}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

function ObscurityChart({ strips }: { strips: InsightsGuestStrip[] }) {
  const VB_W = 1000;
  const STRIP_H = 130;
  const CLUSTER_GAP = 32; // user-units between clusters

  const totalBars = strips.reduce((sum, s) => sum + s.recs.length, 0);
  if (totalBars === 0) return null;

  const totalGap = CLUSTER_GAP * Math.max(0, strips.length - 1);
  const slotW = (VB_W - totalGap) / totalBars;

  let cursor = 0;
  // Dedupe extreme labels across clusters: if two artists share the same
  // most-obscure (or most-mainstream) pick, walk the next cluster's list to
  // find a different title so the chart shows variety.
  const usedTopTitles = new Set<string>();
  const usedBotTitles = new Set<string>();
  const clusters = strips.map((strip) => {
    const startX = cursor;
    const widthX = slotW * strip.recs.length;
    const endX = startX + widthX;
    cursor = endX + CLUSTER_GAP;

    const topRec =
      strip.recs.find((r) => !usedTopTitles.has(r.title)) ?? strip.recs[0];
    usedTopTitles.add(topRec.title);

    const botRec =
      [...strip.recs].reverse().find((r) => !usedBotTitles.has(r.title)) ??
      strip.recs[strip.recs.length - 1];
    usedBotTitles.add(botRec.title);

    return {
      strip,
      startX,
      endX,
      widthX,
      centerX: startX + widthX / 2,
      topRec,
      botRec,
    };
  });

  const pct = (x: number) => `${(x / VB_W) * 100}%`;

  return (
    <section className="mb-16">
      <div className="flex items-baseline justify-between mb-2 gap-4">
        <h2 className="font-serif text-2xl sm:text-3xl text-ink">
          <span className="italic">Obscurity fingerprints</span>
        </h2>
        <span className="text-[11px] uppercase tracking-[0.22em] text-ink-faint shrink-0">
          Films · TV · Books
        </span>
      </div>
      <p className="text-sm sm:text-base text-ink-muted mb-8 max-w-2xl leading-relaxed">
        Every pick from every guest. Within each cluster, picks run from most
        obscure (left) to most mainstream (right). Tall lines = niche; short
        lines = household name.
      </p>

      {/* Top extreme labels — distinct obscure pick per guest, anchored to cluster's left edge */}
      <div className="relative h-5 mb-1 text-[11px] sm:text-xs text-ink-muted">
        {clusters.map((c) => (
          <a
            key={c.strip.guest.id}
            href={linkFor(c.topRec.title, c.topRec.mediaType, c.topRec.wikiUrl)}
            target="_blank"
            rel="noopener noreferrer"
            className="absolute top-0 truncate text-left pr-1 hover:text-ink transition-colors"
            style={{ left: pct(c.startX), width: pct(c.widthX) }}
            title={`Obscure pick: ${c.topRec.title} · ${c.topRec.mediaType} · score ${c.topRec.score}`}
          >
            <span className="italic">{c.topRec.title}</span>
            <span className="text-ink-faint tabular-nums"> · {c.topRec.score}</span>
          </a>
        ))}
      </div>

      {/* SVG bars */}
      <svg
        viewBox={`0 0 ${VB_W} ${STRIP_H}`}
        preserveAspectRatio="none"
        className="w-full block"
        style={{ height: STRIP_H }}
        aria-label="Obscurity scores per pick, clustered by guest"
      >
        {/* score=50 reference */}
        <line
          x1={0}
          y1={STRIP_H * 0.5}
          x2={VB_W}
          y2={STRIP_H * 0.5}
          stroke="#efe9dc"
          strokeWidth={1}
          strokeDasharray="2 3"
          vectorEffect="non-scaling-stroke"
        />
        {/* baseline */}
        <line
          x1={0}
          y1={STRIP_H}
          x2={VB_W}
          y2={STRIP_H}
          stroke="#e6e0d4"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
        {clusters.flatMap((c) =>
          c.strip.recs.map((rec, i) => {
            const cx = c.startX + i * slotW + slotW * 0.5;
            const h = (rec.score / 100) * STRIP_H;
            // Lighter on mobile — when bars are densely packed, full opacity
            // reads as a solid black mass.
            const opacityCls =
              rec.source === "llm"
                ? "opacity-25 sm:opacity-40"
                : "opacity-50 sm:opacity-80";
            return (
              <line
                key={`${c.strip.guest.id}-${rec.workId}`}
                x1={cx}
                y1={STRIP_H - h}
                x2={cx}
                y2={STRIP_H}
                stroke="#c2410c"
                strokeWidth={2}
                className={opacityCls}
                vectorEffect="non-scaling-stroke"
              >
                <title>
                  {`${rec.title} · ${rec.mediaType} · score ${rec.score}${rec.source === "llm" ? " (AI-rated)" : ""}`}
                </title>
              </line>
            );
          })
        )}
      </svg>

      {/* Bottom extreme labels — distinct mainstream pick per guest, anchored to cluster's right edge */}
      <div className="relative h-5 mt-1 text-[11px] sm:text-xs text-ink-muted">
        {clusters.map((c) => (
          <a
            key={c.strip.guest.id}
            href={linkFor(c.botRec.title, c.botRec.mediaType, c.botRec.wikiUrl)}
            target="_blank"
            rel="noopener noreferrer"
            className="absolute top-0 truncate text-right pl-1 hover:text-ink transition-colors"
            style={{ left: pct(c.startX), width: pct(c.widthX) }}
            title={`Mainstream pick: ${c.botRec.title} · ${c.botRec.mediaType} · score ${c.botRec.score}`}
          >
            <span className="italic">{c.botRec.title}</span>
            <span className="text-ink-faint tabular-nums"> · {c.botRec.score}</span>
          </a>
        ))}
      </div>

      {/* Per-guest avg score below the chart */}
      <div className="relative h-24 mt-6 sm:mt-8">
        {clusters.map((c, i) => (
          <motion.div
            key={c.strip.guest.id}
            className="absolute top-0 text-center"
            style={{ left: pct(c.startX), width: pct(c.widthX) }}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: Math.min(i * 0.06, 0.25), ease: "easeOut" }}
          >
            <Link
              to={`/guests/${c.strip.guest.id}`}
              className="block hover:text-accent transition-colors"
            >
              <p className="text-[10px] sm:text-[11px] uppercase tracking-[0.22em] text-ink-faint mb-1 truncate px-1">
                {c.strip.guest.name}
              </p>
              <p className="font-serif text-3xl sm:text-5xl tabular-nums text-ink leading-none">
                {Math.round(c.strip.avg)}
              </p>
              <p className="text-[10px] uppercase tracking-[0.22em] text-ink-faint mt-2 tabular-nums">
                {c.strip.recs.length} picks
              </p>
            </Link>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

function RecRow({ rec }: any) {
  const isLLM = rec.source === "llm";
  return (
    <div className="border-b border-rule py-4 sm:py-5 flex items-start gap-4">
      <span className="font-serif text-xl sm:text-2xl text-ink tabular-nums shrink-0 w-10 sm:w-12 leading-none mt-0.5">
        {rec.score}
      </span>
      <div className="flex-grow min-w-0">
        <p className="font-serif text-base sm:text-lg text-ink leading-tight mb-1">
          <a
            href={linkFor(rec.work?.title || "", rec.work?.mediaType || "", rec.wikiUrl)}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-accent transition-colors inline-flex items-baseline gap-1.5"
            title={rec.wikiUrl ? undefined : "Search on Google (no Wikipedia entry)"}
          >
            {rec.work?.title}
            <ExternalLink className="w-3 h-3 opacity-40" />
          </a>
        </p>
        <p className="text-[10px] uppercase tracking-[0.22em] text-ink-faint mb-1.5">
          {rec.work?.mediaType}
          {" · "}
          {isLLM ? (
            <span title={rec.llmReason || undefined} className="cursor-help">AI-rated</span>
          ) : (
            <>{formatViews(rec.views)} views/yr</>
          )}
        </p>
        <p className="text-xs text-ink-muted line-clamp-1">
          {rec.recommenders.slice(0, 2).map((r: any, i: number) => (
            <React.Fragment key={r.id}>
              {i > 0 && <span className="text-ink-faint">, </span>}
              <Link
                to={`/guests/${r.id}`}
                className="hover:text-accent transition-colors"
              >
                {r.name}
              </Link>
            </React.Fragment>
          ))}
          {rec.recommenders.length > 2 && (
            <span className="text-ink-faint">
              {" "}
              + {rec.recommenders.length - 2} more
            </span>
          )}
        </p>
      </div>
    </div>
  );
}
