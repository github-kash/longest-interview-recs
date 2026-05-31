import React, { useState } from "react";
import { ExternalLink } from "lucide-react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { WorkImage } from "../lib/data";
import { pickThumbTreatment, tmdbSrcSet, tmdbProfileSrcSet, TMDB_IMG, STRONG_MASK, LIGHT_MASK } from "../lib/thumb";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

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

// Rec-card thumbnail, shared by the Explore feed and guest-profile cards.
// TMDB poster → full-bleed; small Wikipedia cover → native-size on a tint fill;
// no image → monogram. Treatment selection lives in src/lib/thumb.ts.
export function RecThumb({ title, mediaType, image, googleUrl }: { title: string; mediaType?: string; image?: WorkImage; googleUrl?: string }) {
  const tint = MEDIA_TINTS[mediaType || "other"] || MEDIA_TINTS.other;
  const [failed, setFailed] = useState(false);
  // A broken image URL falls back to the monogram.
  const treatment = failed ? "mono" : pickThumbTreatment(image);

  let body: React.ReactNode;
  if (treatment === "fullbleed" && image) {
    body = (
      <>
        {image.source === "tmdb" ? (
          <img
            src={`${TMDB_IMG}/w500${image.posterPath}`}
            srcSet={tmdbSrcSet(image.posterPath)}
            sizes="(min-width: 1024px) 360px, (min-width: 640px) 45vw, 90vw"
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover/thumb:scale-[1.03]"
          />
        ) : image.source === "tmdb-person" ? (
          <img
            src={`${TMDB_IMG}/h632${image.profilePath}`}
            srcSet={tmdbProfileSrcSet(image.profilePath)}
            sizes="(min-width: 1024px) 360px, (min-width: 640px) 45vw, 90vw"
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
            className="absolute inset-0 h-full w-full object-cover object-top transition-transform duration-500 group-hover/thumb:scale-[1.03]"
          />
        ) : (
          <img
            src={image.url}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover/thumb:scale-[1.03]"
          />
        )}
        <div className="absolute inset-0 pointer-events-none" style={{ background: STRONG_MASK }} />
      </>
    );
  } else if (treatment === "fill" && image && (image.source === "wikipedia" || image.source === "itunes")) {
    // Under-sized cover or square podcast art: native size (never upscaled,
    // capped at 160px), centered on the tint.
    body = (
      <div className={cn("absolute inset-0 flex items-center justify-center bg-gradient-to-br", tint)}>
        <img
          src={image.url}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          style={{ maxWidth: Math.min(image.w, 160) }}
          className="relative z-[1] h-auto max-h-[84%] w-auto rounded-[2px] object-contain shadow-[0_4px_16px_rgba(0,0,0,0.35)] transition-transform duration-500 group-hover/thumb:scale-[1.03]"
        />
        <div className="absolute inset-0 z-[2] pointer-events-none" style={{ background: LIGHT_MASK }} />
      </div>
    );
  } else {
    body = (
      <div className={cn("absolute inset-0 flex items-center justify-center bg-gradient-to-br", tint)}>
        <span className="font-serif italic text-7xl sm:text-8xl text-ink/85 leading-none tracking-tight transition-transform duration-500 group-hover/thumb:scale-[1.04]">
          {monogram(title)}
        </span>
        <div className="absolute inset-0 pointer-events-none" style={{ background: LIGHT_MASK }} />
      </div>
    );
  }

  // Search hint stays legible on either a dark poster or a light tint.
  const hint =
    treatment === "fullbleed"
      ? "text-paper/0 group-hover/thumb:text-paper/90"
      : "text-ink/0 group-hover/thumb:text-ink/70";

  const inner = (
    <>
      {body}
      <span className={cn("absolute bottom-3 right-4 z-[3] inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.2em] transition-colors", hint)}>
        Search
        <ExternalLink className="w-3 h-3" />
      </span>
    </>
  );

  const frameCls = "block aspect-[2/3] relative overflow-hidden group/thumb";
  if (googleUrl) {
    return (
      <a href={googleUrl} target="_blank" rel="noopener noreferrer" className={frameCls} aria-label={`Search Google for ${title}`}>
        {inner}
      </a>
    );
  }
  return <div className={frameCls}>{inner}</div>;
}
