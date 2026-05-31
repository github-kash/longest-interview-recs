# Compact rec cards — design

_Date: 2026-05-31 · Status: SHIPPED 2026-05-31 (built autonomously at owner's request — "do your best, no confirmations")_

## Problem

Rec cards are too large — on a 1-column phone, a single card (full-width 2:3 poster ≈ 540px tall + generous padding + an untrimmed quote) fills the whole screen, so you see one card at a time.

## Goals

1. Trim the evidence-snippet text under the thumbnail to ~2 lines, with a "Read more" expander.
2. Shrink the overall card so several fit per screen, especially on mobile — without abandoning the just-shipped poster showcase (keep the 2:3 image prominent).

## Design

**Denser grid (the main lever).** +1 column at every breakpoint: `grid-cols-2 sm:grid-cols-3 lg:grid-cols-4` (was `1 / 2 / 3`), gaps `gap-3 sm:gap-5` (was `6 / 8`). On a ~360px phone this halves card width, so the 2:3 poster drops from ~540px to ~255px tall and two cards sit per row. Posters stay the visual anchor.

**Trimmed quote + Read more.** New shared component `src/components/ReadMoreQuote.tsx`:
- Renders the snippet as the existing italic serif blockquote, `line-clamp-2` when collapsed.
- After layout, measures `scrollHeight > clientHeight` to decide whether the text actually overflows two lines; only then shows a small accent "Read more" / "Read less" toggle (so short quotes stay clean).
- Shared by both card sites so the behaviour can't drift.

**Smaller card body.** Padding `p-4 sm:p-5` (was `6 / 7`); title `text-lg sm:text-xl` (was `text-2xl sm:text-[1.7rem]`); action icons `p-1.5` + `w-3.5` (was `p-2` + `w-4`); tighter margins; "Recommended by" names `text-sm`. Skeletons updated to match so loading reflects the new size.

**Scope.** Applies to the rec cards in `ExplorePage` (Explore feed) and `GuestProfilePage` (guest mentions), plus their skeletons. The existing list/compact (no-thumbnail) view is unchanged structurally; the trimmed quote applies there too. Header/search/filter chrome and the obscurity pages are untouched.

## Non-goals

- No change to the thumbnail aspect ratio (stays 2:3 — cropping posters would hurt the look).
- No horizontal/list-style card relayout (keeps the poster-grid aesthetic).
- Genre filter, people toggle, and other roadmap items are separate.

## Files

- `src/components/ReadMoreQuote.tsx` — new shared clamp+toggle component.
- `src/components/ExplorePage.tsx` — grid, card body, skeleton, `RecommendedBy` sizing.
- `src/components/GuestProfilePage.tsx` — mentions grid, card body, skeleton.
- `CLAUDE.md` — Pipeline note.

## Notes / trade-offs

- 2-column mobile cards are tight; action icons shrink to 14px (sub-44px tap targets) as a deliberate density trade. Revisit if it feels cramped on device.
- Card body markup remains duplicated across the two pages (only the footer differs — multi-source "Recommended by" vs single "From"); the genuinely shared logic (the quote) was extracted, the rest kept parallel to avoid a larger refactor.
