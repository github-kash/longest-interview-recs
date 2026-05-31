# Rec card images — implementation plan

_Date: 2026-05-31 · Branch: `feat/rec-card-images` · Spec: [2026-05-31-rec-card-images-design.md](../specs/2026-05-31-rec-card-images-design.md)_

Build order is dependency-first: data → plumbing → UI → polish → run/audit → docs. Each phase ends with a concrete verification.

## Phase 0 — Prereq (owner)

- Get a free TMDB **v3** API key (themoviedb.org → Settings → API) and add `TMDB_API_KEY=...` to `.env.local`.
- The pipeline degrades gracefully without it (image phase warns + skips), so phases 1–4 can be coded and the UI tested with monogram/Wikipedia before the key exists.

## Phase 1 — TMDB image enrichment (`enrich-works.ts`)

The image phase is **self-contained** and runs after the existing Wikipedia-views and LLM phases. It never reads/writes `annualViews` or `llmScore`.

1. **Type:** add `image` to the `Enriched` interface:
   `image?: { source: "tmdb"; tmdbId: number; tmdbType: "movie" | "tv"; posterPath: string }
            | { source: "wikipedia"; url: string; w: number; h: number }
            | null;`
   (key **absent** = not yet processed; `null` = processed, no image — see spec idempotency note.)
2. **Overrides:** extend `OverrideValue` with an optional `image?: { tmdbId?: number } | null`; handle it in `getOverride`. `image: null` forces monogram; `{ tmdbId }` forces a specific TMDB poster (fetch that id's `poster_path` via `/3/{type}/{id}`).
3. **TMDB client:** add `searchTmdb(title, mediaType)`:
   - `mediaType === "film"` → `GET https://api.themoviedb.org/3/search/movie?api_key=KEY&query=...` (`tmdbType: "movie"`).
   - `mediaType === "tv"` → `/3/search/tv` (`tmdbType: "tv"`).
   - Return `results[0]` with a non-null `poster_path` → `{ tmdbId, tmdbType, posterPath }`, else `null`. Reuse the existing UA/throttle pattern.
4. **Book covers:** for `mediaType === "book"` with a cached `wikiTitle` and no `image`, call the existing `getSummary(wikiTitle)` and read `thumbnail` → `{ source: "wikipedia", url, w, h }` or `null`. (Self-contained; no change to the wiki phase.)
5. **Phase loop:** iterate `out` works lacking the `image` key:
   - override present → apply it (skip lookups);
   - `film`/`tv` → `searchTmdb`;
   - `book` → Wikipedia thumbnail;
   - `other`/`podcast`/`music` → `image: null`.
   Persist `works.json` after each write (matches the LLM phase). Skip if `GEMINI`-style key missing (warn).
6. **Flag:** `--refresh-images` re-fetches even cached `image` keys (parallel to `--refresh`).
7. **Summary counters:** log tmdb-matched / wiki-cover / no-image counts like the other phases.

**Verify:** `npx tsx enrich-works.ts --no-llm` (with key) → inspect `works.json`: Inception (film) has `source:"tmdb"` + `posterPath`; *A Song of Ice and Fire* (book) has `source:"wikipedia"` + `w/h`; an `other` work is `null`. Re-run → image works skipped (idempotent).

## Phase 2 — Plumb `image` through `src/lib/firestore.ts`

1. Locate where `works.json` entries are merged into the normalized work object returned by `getMentionsNormalized()`.
2. Add `image` to that work shape (pass through verbatim).

**Verify:** temporary log in `ExplorePage` confirms `mention.work.image` is populated.

## Phase 3 — `RecThumb` + `CardSkeleton` (`src/components/ExplorePage.tsx`)

1. Frame: `aspect-video` → **`aspect-[2/3]`** in `RecThumb` container **and** `CardSkeleton`.
2. Const `FULLBLEED_MIN_W = 400`. Helper `tmdbSrcset(posterPath)` → `w342/w500/w780` srcset string + a `sizes` string ≈ the responsive column width (`(min-width:1024px) 360px, (min-width:640px) 45vw, 90vw`).
3. Treatment selection (pure, unit-testable — factor into `pickThumbTreatment(image)` returning `"fullbleed" | "fill" | "mono"`):
   - `image.source === "tmdb"` → **fullbleed**: `<img srcset sizes>` `object-cover` + **strong** mask.
   - `image.source === "wikipedia" && image.w < FULLBLEED_MIN_W` → **fill**: native-size centered (`max-width:{w}px`), per-type `MEDIA_TINTS` bg + **light** mask. (`w >= 400` → fullbleed + strong; rare.)
   - else → **mono**: existing `monogram()` on `MEDIA_TINTS` + **light** mask.
4. `onError` on the `<img>` → set local state to fall back to **mono**.
5. `loading="lazy"`, `decoding="async"`.
6. **Remove** the media-type label `<span>` overlay (type still shown in the card body row).
7. Keep the `googleUrl` anchor wrapper, group-hover, and the cards/list `showThumb` toggle.

**Verify:** `npm run dev` → cards show TMDB posters (strong mask), book covers native-size on amber tint (light mask), monograms on tint; list view hides thumbs; a deliberately broken URL falls back to monogram.

## Phase 4 — TMDB attribution (`src/App.tsx`)

Add to the `hidden sm:block` desktop footer: _"Film & TV artwork from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB."_

**Verify:** footer shows the line on desktop.

## Phase 5 — Enrich, audit, override

1. `npm run enrich:works` (full, with key).
2. Audit matches: scan `works.json` for `image.source === "tmdb"` where the matched title looks wrong (spot-check Indian/ambiguous titles). Add `works-overrides.json` entries (`{ "image": { "tmdbId": N } }` or `{ "image": null }`) for bad matches.
3. Re-run to apply overrides.

## Phase 6 — Docs

Update `CLAUDE.md`: move rec-card-images out of **Pipeline** (shipped 2026-05-31); add **Decision** (TMDB for poster art, why not Open Library / Wikipedia-for-posters); add **Gotchas** (TMDB popularity-match can be wrong → `works-overrides.json` image override; books render native-size because Wikipedia covers are low-res). Fold in the earlier `/init` edits if still uncommitted.

## Testing & checks

- `npx vitest run` — existing `ingest.test.ts` stays green; optionally add a unit test for `pickThumbTreatment` / `tmdbSrcset`.
- `npx tsc --noEmit` — clean (build doesn't type-check, so run this explicitly).
- Manual UI pass per phases 3–4.

## Rollback

`image` is additive and ignored if unused. To disable the feature, revert `ExplorePage.tsx` + `firestore.ts`; `works.json` `image` fields are inert.
