import { useLayoutEffect, useRef, useState } from "react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// The evidence snippet under a rec card, clamped to 2 lines with a "Read more"
// toggle. The toggle only appears when the text actually overflows two lines
// (measured after layout), so short quotes stay clean. Shared by ExplorePage
// and GuestProfilePage so the behaviour can't drift between them.
export function ReadMoreQuote({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLQuoteElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Measure against the clamped height; only meaningful while collapsed.
    if (!expanded) setOverflowing(el.scrollHeight > el.clientHeight + 1);
  }, [text, expanded]);

  return (
    <div className={cn("mb-4", className)}>
      <blockquote
        ref={ref}
        className={cn(
          "font-serif italic text-ink-muted text-sm leading-relaxed border-l-2 border-accent/40 pl-3",
          !expanded && "line-clamp-2"
        )}
      >
        {text}
      </blockquote>
      {(overflowing || expanded) && (
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="mt-1.5 text-[10px] uppercase tracking-[0.18em] text-accent/80 hover:text-accent transition-colors"
          aria-expanded={expanded}
        >
          {expanded ? "Read less" : "Read more"}
        </button>
      )}
    </div>
  );
}
