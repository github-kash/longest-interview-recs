import React, { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { getGuestWithMentions } from "../lib/firestore";
import { User, Film, Book, Tv, Mic, ChevronLeft, ExternalLink, Heart, Youtube } from "lucide-react";
import { motion } from "motion/react";
import { useIsSaved, useToggleSaved } from "../lib/savedStore";
import { useViewMode } from "../lib/viewMode";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const MediaTypeIcon = ({ type, className = "w-3.5 h-3.5" }: { type?: string; className?: string }) => {
  switch (type) {
    case "film": return <Film className={className} />;
    case "book": return <Book className={className} />;
    case "tv": return <Tv className={className} />;
    case "podcast": return <Mic className={className} />;
    default: return null;
  }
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

function HeroSkeleton() {
  return (
    <div className="mb-12 pb-8 border-b border-rule animate-pulse">
      <div className="h-3 bg-rule-soft rounded w-24 mb-8" />
      <div className="flex flex-col md:flex-row md:items-end gap-6 md:gap-10">
        <div className="w-40 h-40 md:w-48 md:h-48 rounded-full md:rounded-lg bg-rule-soft flex-shrink-0 mx-auto md:mx-0" />
        <div className="flex-grow space-y-4">
          <div className="h-3 bg-rule-soft rounded w-16" />
          <div className="h-12 bg-rule-soft rounded w-3/4" />
          <div className="h-4 bg-rule-soft rounded w-full" />
          <div className="h-4 bg-rule-soft rounded w-5/6" />
        </div>
      </div>
    </div>
  );
}

function MentionCardSkeleton() {
  return (
    <div className="bg-paper-soft border border-rule rounded-lg overflow-hidden animate-pulse">
      <div className="aspect-video bg-rule-soft" />
      <div className="p-6 sm:p-7 space-y-3">
        <div className="h-3 bg-rule-soft rounded w-16" />
        <div className="h-7 bg-rule-soft rounded w-3/4" />
        <div className="h-4 bg-rule-soft rounded w-1/3" />
      </div>
    </div>
  );
}

export default function GuestProfilePage() {
  const { guestId } = useParams<{ guestId: string }>();
  const [guest, setGuest] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (guestId) {
      setLoading(true);
      getGuestWithMentions(guestId).then(data => {
        setGuest(data);
        setLoading(false);
      });
    }
  }, [guestId]);

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-5 sm:px-8 pt-8 sm:pt-16">
        <HeroSkeleton />
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-8">
          {Array.from({ length: 3 }).map((_, i) => <MentionCardSkeleton key={i} />)}
        </div>
      </div>
    );
  }

  if (!guest) {
    return (
      <div className="max-w-6xl mx-auto px-5 sm:px-8 py-20 text-center">
        <p className="font-serif italic text-3xl text-ink-muted mb-3">Guest not found.</p>
        <Link to="/guests" className="text-sm text-accent hover:underline">
          Back to all guests
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-5 sm:px-8 pt-8 sm:pt-16">
      <Link
        to="/guests"
        className="inline-flex items-center text-[11px] uppercase tracking-[0.22em] text-ink-faint hover:text-ink mb-8 transition-colors"
      >
        <ChevronLeft className="w-3.5 h-3.5 mr-1" />
        All Guests
      </Link>

      <header className="mb-12 sm:mb-16 pb-10 border-b border-rule">
        <div className="flex flex-col md:flex-row md:items-end gap-6 md:gap-10">
          <div className="w-40 h-40 md:w-48 md:h-48 rounded-full md:rounded-lg overflow-hidden bg-accent-soft flex-shrink-0 flex items-center justify-center text-accent mx-auto md:mx-0">
            {guest.imageUrl ? (
              <img
                src={guest.imageUrl}
                alt={guest.name}
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <User className="w-20 h-20" />
            )}
          </div>

          <div className="flex-grow text-center md:text-left">
            <p className="text-[11px] uppercase tracking-[0.28em] text-ink-faint mb-3">
              Guest
            </p>
            <h1 className="font-serif italic text-5xl sm:text-6xl lg:text-7xl leading-[0.95] text-ink mb-4 tracking-tight">
              {guest.name}
            </h1>
            {guest.bio && (
              <p className="font-serif text-lg sm:text-xl text-ink-muted leading-relaxed max-w-2xl">
                {guest.bio}
                {guest.source && (
                  <>
                    {" "}
                    <a
                      href={guest.source}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[10px] uppercase tracking-[0.22em] text-ink-faint hover:text-accent transition-colors align-middle ml-1"
                    >
                      Wiki ↗
                    </a>
                  </>
                )}
              </p>
            )}
          </div>
        </div>
      </header>

      {guest.episodes && guest.episodes.length > 0 && (
        <section className="mb-14">
          <div className="flex items-baseline justify-between mb-6">
            <h2 className="font-serif text-2xl sm:text-3xl text-ink">
              <span className="italic">{guest.episodes.length === 1 ? "Episode" : "Episodes"}</span>
              {guest.episodes.length > 1 && (
                <span className="text-ink-faint"> ({guest.episodes.length})</span>
              )}
            </h2>
          </div>
          <div className={cn(
            "grid gap-4 sm:gap-6",
            guest.episodes.length === 1
              ? "grid-cols-1 max-w-2xl"
              : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
          )}>
            {guest.episodes.map((ep: any) => (
              <a
                key={ep.id}
                href={`https://youtube.com/watch?v=${ep.youtubeId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="group block bg-paper-soft border border-rule rounded-lg overflow-hidden hover:border-ink/50 transition-colors"
              >
                <div className="aspect-video bg-rule-soft overflow-hidden relative">
                  {ep.youtubeId && (
                    <img
                      src={`https://i.ytimg.com/vi/${ep.youtubeId}/maxresdefault.jpg`}
                      alt={ep.title}
                      loading="lazy"
                      className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-[1.03]"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (img.src.includes("maxresdefault")) {
                          img.src = `https://i.ytimg.com/vi/${ep.youtubeId}/mqdefault.jpg`;
                        } else {
                          img.style.opacity = "0";
                        }
                      }}
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end justify-end p-3">
                    <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.2em] text-white font-medium bg-black/60 px-2.5 py-1 rounded-full">
                      <Youtube className="w-3 h-3" />
                      Watch
                    </span>
                  </div>
                </div>
                <div className="p-4">
                  <p className="text-[10px] uppercase tracking-[0.22em] text-ink-faint mb-1.5">
                    {ep.publishedAt ? formatDate(ep.publishedAt) : "Episode"}
                  </p>
                  <p className="text-sm text-ink leading-snug line-clamp-2 group-hover:text-accent transition-colors">
                    {ep.title}
                  </p>
                </div>
              </a>
            ))}
          </div>
        </section>
      )}

      <div className="flex items-baseline justify-between mb-8">
        <h2 className="font-serif text-2xl sm:text-3xl text-ink">
          <span className="italic">Recommendations</span>
          <span className="text-ink-faint"> ({guest.mentions.length})</span>
        </h2>
      </div>

      {guest.mentions.length === 0 ? (
        <div className="text-center py-16 border-y border-rule">
          <p className="font-serif italic text-2xl text-ink-muted mb-2">
            No reviewed recommendations yet.
          </p>
          <p className="text-sm text-ink-faint">Check back soon.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-8">
          {guest.mentions.map((m: any, i: number) => (
            <MentionCard key={m.id} mention={m} index={i} />
          ))}
        </div>
      )}
    </div>
  );
}

function MentionCard({ mention: m, index = 0 }: any) {
  const youtubeId = m.episode?.youtubeId;
  const youtubeUrl = youtubeId ? `https://youtube.com/watch?v=${youtubeId}` : null;
  const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(
    [m.work?.title, m.work?.mediaType, m.work?.creator].filter(Boolean).join(" ")
  )}`;
  const saved = useIsSaved(m.id);
  const toggleSaved = useToggleSaved();
  const [view] = useViewMode();
  const showThumb = view === "cards";

  return (
    <motion.article
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: Math.min(index * 0.04, 0.5), ease: "easeOut" }}
      className="group bg-paper-soft border border-rule rounded-lg overflow-hidden flex flex-col hover:border-ink/50 transition-colors"
    >
      {showThumb && (
        <RecThumb title={m.work?.title || ""} mediaType={m.work?.mediaType} googleUrl={googleUrl} />
      )}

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

        <h3 className="font-serif text-2xl leading-[1.15] text-ink font-medium mb-1.5">
          {m.work?.title}
        </h3>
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

        {m.episode?.title && (
          <div className="mt-auto pt-4 border-t border-rule-soft">
            <p className="text-[10px] uppercase tracking-[0.22em] text-ink-faint mb-1">
              From
            </p>
            <p className="text-sm text-ink line-clamp-1">{m.episode.title}</p>
            {m.episode?.publishedAt && (
              <p className="text-xs text-ink-faint mt-1">
                {formatDate(m.episode.publishedAt)}
              </p>
            )}
          </div>
        )}
      </div>
    </motion.article>
  );
}
