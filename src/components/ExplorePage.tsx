import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { getMentionsNormalized } from "../lib/firestore";
import { Film, Book, Tv, Mic, Search, ExternalLink, Heart, Youtube, LayoutGrid, List } from "lucide-react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { motion } from "motion/react";
import { useIsSaved, useSavedCount, useSavedIds, useToggleSaved } from "../lib/savedStore";
import { useViewMode } from "../lib/viewMode";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const MEDIA_TYPES = ["all", "film", "book", "tv", "podcast"] as const;
type MediaFilter = typeof MEDIA_TYPES[number];

const MediaTypeIcon = ({ type, className = "w-3.5 h-3.5" }: { type?: string; className?: string }) => {
  switch (type) {
    case "film": return <Film className={className} />;
    case "book": return <Book className={className} />;
    case "tv": return <Tv className={className} />;
    case "podcast": return <Mic className={className} />;
    default: return null;
  }
};

const formatType = (t: MediaFilter) => {
  if (t === "all") return "All";
  if (t === "tv") return "TV";
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const formatDate = (iso?: string) => {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString("en-US", { month: "short", year: "numeric" });
  } catch {
    return "";
  }
};

const MEDIA_TINTS: Record<string, string> = {
  film: "from-slate-200 via-slate-100 to-stone-50",
  book: "from-amber-100 via-amber-50 to-stone-50",
  tv: "from-emerald-100 via-emerald-50 to-stone-50",
  podcast: "from-violet-100 via-violet-50 to-stone-50",
  music: "from-rose-100 via-rose-50 to-stone-50",
  other: "from-stone-200 via-stone-100 to-stone-50",
};

const MONO_SKIP = new Set(["the", "a", "an", "of", "and", "or", "to", "in", "on", "for", "&", "with"]);

function monogram(title: string): string {
  const words = (title || "").trim().split(/\s+/).filter((w) => w && !MONO_SKIP.has(w.toLowerCase()));
  const clean = (s: string) => s.replace(/[^A-Za-z0-9]/g, "");
  if (words.length === 0) {
    const c = clean(title || "");
    return (c.slice(0, 2) || "·").toUpperCase();
  }
  if (words.length === 1) {
    const c = clean(words[0]);
    return ((c.length >= 2 ? c.slice(0, 2) : c) || "·").toUpperCase();
  }
  const a = clean(words[0])[0] || "";
  const b = clean(words[1])[0] || "";
  return (a + b).toUpperCase() || "·";
}

function RecThumb({ title, mediaType, googleUrl }: { title: string; mediaType?: string; googleUrl?: string }) {
  const tint = MEDIA_TINTS[mediaType || "other"] || MEDIA_TINTS.other;
  const mark = monogram(title);

  const inner = (
    <div className={cn("absolute inset-0 bg-gradient-to-br", tint)}>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="font-serif italic text-7xl sm:text-8xl text-ink/85 leading-none tracking-tight transition-transform duration-500 group-hover/thumb:scale-[1.04]">
          {mark}
        </span>
      </div>
      {mediaType && (
        <span className="absolute bottom-3 left-4 inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.22em] text-ink/55">
          <MediaTypeIcon type={mediaType} className="w-3 h-3" />
          {mediaType}
        </span>
      )}
      <span className="absolute bottom-3 right-4 inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.2em] text-ink/0 group-hover/thumb:text-ink/70 transition-colors">
        Search
        <ExternalLink className="w-3 h-3" />
      </span>
    </div>
  );

  if (googleUrl) {
    return (
      <a
        href={googleUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="block aspect-video relative overflow-hidden group/thumb"
        aria-label={`Search Google for ${title}`}
      >
        {inner}
      </a>
    );
  }
  return <div className="aspect-video relative overflow-hidden group/thumb">{inner}</div>;
}

function CardSkeleton() {
  return (
    <div className="bg-paper-soft border border-rule rounded-lg overflow-hidden animate-pulse">
      <div className="aspect-video bg-rule-soft" />
      <div className="p-6 sm:p-7 space-y-3">
        <div className="h-3 bg-rule-soft rounded w-16" />
        <div className="h-7 bg-rule-soft rounded w-3/4" />
        <div className="h-4 bg-rule-soft rounded w-1/3" />
        <div className="space-y-2 pt-3">
          <div className="h-3 bg-rule-soft rounded w-full" />
          <div className="h-3 bg-rule-soft rounded w-5/6" />
        </div>
        <div className="h-px bg-rule-soft w-full mt-4" />
        <div className="flex items-center gap-2 pt-2">
          <div className="w-6 h-6 bg-rule-soft rounded-full" />
          <div className="h-4 bg-rule-soft rounded w-32" />
        </div>
      </div>
    </div>
  );
}

export default function ExplorePage() {
  const [mentions, setMentions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedType, setSelectedType] = useState<MediaFilter>("all");
  const [savedOnly, setSavedOnly] = useState(false);
  const savedCount = useSavedCount();
  const savedIds = useSavedIds();
  const [view, setView] = useViewMode();

  useEffect(() => {
    getMentionsNormalized().then(data => {
      setMentions(data.filter(m => m.isReviewed));
      setLoading(false);
    });
  }, []);

  // Auto-clear "saved only" if the user removes the last saved item.
  useEffect(() => {
    if (savedOnly && savedCount === 0) setSavedOnly(false);
  }, [savedOnly, savedCount]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: mentions.length };
    for (const m of mentions) {
      const t = m.work?.mediaType;
      if (t) c[t] = (c[t] || 0) + 1;
    }
    return c;
  }, [mentions]);

  const filteredMentions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mentions.filter((m) => {
      if (savedOnly && !savedIds.has(m.id)) return false;
      if (selectedType !== "all" && m.work?.mediaType !== selectedType) return false;
      if (!q) return true;
      const additional = m.additionalSources || [];
      return (
        m.work?.title?.toLowerCase().includes(q) ||
        m.work?.creator?.toLowerCase().includes(q) ||
        m.guest?.name?.toLowerCase().includes(q) ||
        m.episode?.title?.toLowerCase().includes(q) ||
        additional.some((s: any) =>
          s.guest?.name?.toLowerCase().includes(q) ||
          s.episode?.title?.toLowerCase().includes(q)
        )
      );
    });
  }, [mentions, searchQuery, selectedType, savedOnly, savedIds]);

  return (
    <div className="max-w-6xl mx-auto px-5 sm:px-8 pt-8 sm:pt-16">
      {/* Header */}
      <header className="mb-10 sm:mb-14">
        <p className="text-[11px] uppercase tracking-[0.28em] text-ink-faint mb-4">
          Chalchitra Talks · The Longest Interview
        </p>
        <h1 className="font-serif text-5xl sm:text-6xl lg:text-7xl leading-[0.95] text-ink mb-4 tracking-tight">
          <span className="italic">Recommendations</span>
          <span className="text-ink-faint"> from</span>
          <br className="hidden sm:block" />
          <span className="text-ink-faint"> </span>
          <span className="italic">The Longest Interview.</span>
        </h1>
        <p className="text-base sm:text-lg text-ink-muted max-w-2xl leading-relaxed">
          Books, films, shows, and podcasts mentioned by guests on the internet's most
          patient conversations.
        </p>
      </header>

      {/* Search + view toggle */}
      <div className="mb-5 flex items-center gap-3 max-w-2xl">
        <div className="relative group flex-1">
          <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
            <Search className="h-4 w-4 text-ink-faint group-focus-within:text-ink transition-colors" />
          </div>
          <input
            type="text"
            placeholder="Search a title, guest, or creator…"
            className="block w-full pl-11 pr-4 py-3 bg-paper-soft border border-rule rounded-lg text-ink placeholder-ink-faint focus:outline-none focus:border-ink focus:bg-paper transition-colors font-sans"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <div className="inline-flex items-center bg-paper-soft border border-rule rounded-full p-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setView("cards")}
            className={cn(
              "p-2 rounded-full transition-colors",
              view === "cards" ? "bg-ink text-paper" : "text-ink-faint hover:text-ink"
            )}
            aria-label="Card view (with thumbnails)"
            aria-pressed={view === "cards"}
            title="With thumbnails"
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setView("list")}
            className={cn(
              "p-2 rounded-full transition-colors",
              view === "list" ? "bg-ink text-paper" : "text-ink-faint hover:text-ink"
            )}
            aria-label="Compact view (no thumbnails)"
            aria-pressed={view === "list"}
            title="Without thumbnails"
          >
            <List className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Filter pills */}
      <div className="mb-10 sm:mb-12">
        <div className="flex flex-wrap items-center gap-2 pb-1">
          {savedCount > 0 && (
            <>
              <button
                onClick={() => setSavedOnly((s) => !s)}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11px] uppercase tracking-[0.2em] transition-colors border whitespace-nowrap",
                  savedOnly
                    ? "bg-accent text-paper border-accent"
                    : "bg-paper-soft text-ink-muted border-rule hover:border-accent hover:text-accent"
                )}
                aria-pressed={savedOnly}
              >
                <Heart
                  className="w-3 h-3"
                  fill={savedOnly ? "currentColor" : "none"}
                  strokeWidth={savedOnly ? 0 : 2.5}
                />
                <span>Saved</span>
                <span className={cn("ml-0.5 tabular-nums text-[10px]", savedOnly ? "opacity-70" : "opacity-60")}>
                  {savedCount}
                </span>
              </button>
              <span className="hidden sm:inline-block w-px h-5 bg-rule mx-1" aria-hidden />
            </>
          )}
          {MEDIA_TYPES.map((t) => {
            const isActive = selectedType === t;
            const count = counts[t] || 0;
            return (
              <button
                key={t}
                onClick={() => setSelectedType(t)}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11px] uppercase tracking-[0.2em] transition-colors border whitespace-nowrap",
                  isActive
                    ? "bg-ink text-paper border-ink"
                    : "bg-paper-soft text-ink-muted border-rule hover:border-ink hover:text-ink"
                )}
              >
                {t !== "all" && <MediaTypeIcon type={t} className="w-3 h-3" />}
                <span>{formatType(t)}</span>
                {count > 0 && (
                  <span className={cn("ml-0.5 tabular-nums text-[10px]", isActive ? "opacity-60" : "opacity-50")}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Grid */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-8">
          {Array.from({ length: 6 }).map((_, i) => <CardSkeleton key={i} />)}
        </div>
      ) : filteredMentions.length === 0 ? (
        <div className="text-center py-20 border-y border-rule">
          <p className="font-serif italic text-2xl text-ink-muted mb-2">Nothing here yet.</p>
          <p className="text-sm text-ink-faint">
            {searchQuery
              ? <>No recommendations match <span className="italic">"{searchQuery}"</span>.</>
              : savedOnly
                ? "Nothing saved matches this filter."
                : "Try a different filter."}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-8">
          {filteredMentions.map((m, i) => (
            <RecommendationCard key={m.id} mention={m} index={i} showThumb={view === "cards"} />
          ))}
        </div>
      )}
    </div>
  );
}

function RecommendedBy({ mention: m }: { mention: any }) {
  const sources = [
    { guest: m.guest, episode: m.episode },
    ...((m.additionalSources || []).map((s: any) => ({ guest: s.guest, episode: s.episode }))),
  ].filter((s) => s.guest);
  const total = sources.length;
  const visible = sources.slice(0, 2);
  const hidden = total - visible.length;
  const isMulti = total > 1;

  return (
    <>
      <p className="text-[10px] uppercase tracking-[0.22em] text-ink-faint mb-1.5">
        Recommended by
      </p>
      <p className="font-serif text-base text-ink leading-snug">
        {visible.map((s, i) => (
          <React.Fragment key={i}>
            {i > 0 && <span className="text-ink-faint">, </span>}
            <Link
              to={`/guests/${s.guest?.id}`}
              className="hover:text-accent transition-colors"
            >
              {s.guest?.name}
            </Link>
          </React.Fragment>
        ))}
        {hidden > 0 && <span className="text-ink-faint"> + {hidden} more</span>}
      </p>
      {isMulti ? (
        <p className="mt-2.5 text-xs text-ink-faint">
          Across {total} episodes
        </p>
      ) : m.episode?.title ? (
        <p className="mt-2.5 text-xs text-ink-faint line-clamp-1">
          {m.episode.title}
          {m.episode?.publishedAt && ` · ${formatDate(m.episode.publishedAt)}`}
        </p>
      ) : null}
    </>
  );
}

function RecommendationCard({ mention: m, index = 0, showThumb = true }: any) {
  const youtubeId = m.episode?.youtubeId;
  const youtubeUrl = youtubeId ? `https://youtube.com/watch?v=${youtubeId}` : null;
  const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(
    [m.work?.title, m.work?.mediaType, m.work?.creator].filter(Boolean).join(" ")
  )}`;
  const saved = useIsSaved(m.id);
  const toggleSaved = useToggleSaved();

  return (
    <motion.article
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: Math.min(index * 0.04, 0.5), ease: "easeOut" }}
      className="group bg-paper-soft border border-rule rounded-lg overflow-hidden flex flex-col hover:border-ink/50 transition-colors"
    >
      {/* Monogram thumbnail (per rec, clickable → Google search) */}
      {showThumb && (
        <RecThumb title={m.work?.title || ""} mediaType={m.work?.mediaType} googleUrl={googleUrl} />
      )}

      {/* Body */}
      <div className="p-6 sm:p-7 flex flex-col flex-grow">
        <div className="flex items-center justify-between mb-4">
          <span className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.22em] text-ink-muted">
            <MediaTypeIcon type={m.work?.mediaType} className="w-3 h-3" />
            {m.work?.mediaType}
          </span>
          <div className="flex items-center gap-1 -mr-2">
            <button
              type="button"
              onClick={() => toggleSaved(m.id)}
              className={cn(
                "p-2 transition-colors",
                saved ? "text-accent" : "text-ink-faint hover:text-accent"
              )}
              aria-label={saved ? "Remove from saved" : "Save for later"}
              aria-pressed={saved}
              title={saved ? "Saved" : "Save for later"}
            >
              <Heart
                className="w-4 h-4"
                fill={saved ? "currentColor" : "none"}
                strokeWidth={saved ? 0 : 2}
              />
            </button>
            <a
              href={googleUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="p-2 text-ink-faint hover:text-accent transition-colors"
              aria-label="Search Google"
              title="Search on Google"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
            {youtubeUrl && (
              <a
                href={youtubeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="p-2 text-ink-faint hover:text-[#c4302b] transition-colors"
                aria-label="Watch the episode on YouTube"
                title="Watch episode"
              >
                <Youtube className="w-4 h-4" />
              </a>
            )}
          </div>
        </div>

        <h2 className="font-serif text-2xl sm:text-[1.7rem] leading-[1.15] text-ink font-medium mb-1.5">
          {m.work?.title}
        </h2>
        {m.work?.creator && (
          <p className="font-sans italic text-ink-muted text-sm mb-5">
            {m.work.creator}
          </p>
        )}

        {m.evidenceSnippet && (
          <blockquote className="font-serif italic text-ink-muted text-base leading-relaxed border-l-2 border-accent/40 pl-4 mb-6">
            {m.evidenceSnippet}
          </blockquote>
        )}

        <div className="mt-auto pt-5 border-t border-rule-soft">
          <RecommendedBy mention={m} />
        </div>
      </div>
    </motion.article>
  );
}
