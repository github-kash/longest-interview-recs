# Rec card images — design

_Date: 2026-05-31 · Status: approved design, pre-implementation_

## Summary

Add poster/cover artwork to recommendation cards on `ExplorePage`, in a **portrait 2:3** frame. Images are sourced primarily from **TMDB** (film/TV) with **Wikipedia** book covers, and a **monogram fallback** everywhere else. Rendering is resolution-scalable (TMDB `srcset`) and the backdrop for non-full-bleed cards reuses the site's existing **per-media-type warm tints** so the feature stays on-brand. The obscurity-scoring pipeline is untouched.

This supersedes the parked "read `thumbnail.source` from Wikipedia" plan, which was abandoned once we verified Wikipedia stores film/TV/book posters at a legally-mandated low resolution (~220–280px, no larger version available) — too soft for the card sizes.

## Goals

- Crisp images at the right resolution per device DPR.
- Cohesive with the warm cream/ink editorial aesthetic.
- Graceful, no-broken-image fallback.
- Idempotent, cache-friendly enrichment; **no impact** on `annualViews` / `llmScore`.

## Non-goals

- Open Library book covers (considered, declined — spotty for Indian titles, more work).
- Images for `other` / `podcast` / `music` / people (monogram — avoids the wrong-match problem, e.g. a "9/11 jokes" → bin Laden photo).
- Blurred-backdrop treatment (superseded by tint fill).
- Any change to obscurity scoring.

## Decisions (locked)

### Image source by media type

| Media type | Source | Notes |
|---|---|---|
| **film, tv** | **TMDB** | `/search/movie` + `/search/tv`, top-popularity result. High-res, true 2:3. Run on **all** film/tv works (not just Wikipedia-matched) — TMDB covers niche/Indian titles better, so image coverage may exceed the Wikipedia match count. |
| **book** | **Wikipedia** | Reuse the `thumbnail.source` already fetched in `enrich-works.ts`. ~250px native → rendered native-size (see rendering). ~33 books. |
| **other, podcast, music** | **none → monogram** | Deliberately no image. |
| any unmatched | **none → monogram** | Existing `RecThumb` monogram, re-fit to 2:3. |

### Rendering treatment by image size

Two visual treatments, chosen by the image's native pixel width:

1. **Full-bleed** (image is large enough to fill the frame crisply, i.e. native width ≥ `FULLBLEED_MIN_W`): `object-fit: cover` to fill the 2:3 frame + a **strong** diagonal mask. TMDB posters always hit this path.
2. **Native-size + tint fill** (image is under-sized): render the image at its native size, centered, capped so it is never upscaled; fill the surrounding 2:3 area with the work's **per-media-type warm tint** + a **light** diagonal mask. Wikipedia book covers (and any rare low-res image) hit this path. This is the user's explicit "size to original if smaller, fill the rest" requirement, applied to **any** under-sized image, not just books.
3. **No image** → **monogram** on the per-media-type warm tint + light diagonal mask.

### Diagonal mask

Dark anchored at **bottom-left**, fading to transparent toward the **top-right**. Two intensities:
- **Strong** (full-bleed posters): `linear-gradient(to top right, rgba(18,16,13,.66) 0%, rgba(18,16,13,.24) 40%, rgba(18,16,13,0) 70%)`
- **Light** (native-fill tiles + monogram): `linear-gradient(to top right, rgba(18,16,13,.42) 0%, rgba(18,16,13,.12) 42%, rgba(18,16,13,0) 66%)`

The shared diagonal direction unifies full-bleed and tint-fill cards.

### Backdrop unification

Under-sized-image fills **and** monogram fallbacks both use the **existing per-media-type tints** (`MEDIA_TINTS` in `ExplorePage.tsx`: film=slate, book=amber, tv=emerald, podcast=violet, music=rose, other=stone). Navy was explored and rejected as a departure from the warm palette.

### Other UI

- **Remove** the media-type text label overlaid on the thumbnail — the type is already shown in the card body row. Applies to image and monogram tiles.
- Keep: clickable thumbnail → Google search, the cards/list view toggle, the heart/save and external/YouTube actions.

## Data layer — `enrich-works.ts` + `works.json`

### New TMDB image phase

A third phase in `enrich-works.ts`, after the Wikipedia-views and LLM phases, fully independent of them (does not read or write `annualViews` / `llmScore`).

- For every work with `mediaType ∈ {film, tv}` that has no cached `image`:
  - Query TMDB `GET /3/search/movie` (film) or `/3/search/tv` (tv) with `query=title`.
  - Pick `results[0]` (TMDB sorts by popularity). If it has a `poster_path`, store the image; else leave `image: null` → monogram.
  - Persist after each lookup (mirrors the LLM phase's incremental save) so a crash/quota issue doesn't lose progress.
- For `mediaType === book`: when the Wikipedia summary returned a `thumbnail`, store `{ source: "wikipedia", url, w, h }` (width/height drive the under-sized rule). Books with no Wikipedia thumbnail → `image: null`.
- Idempotent: the **presence of the `image` key** marks a work as processed — a *missing* key means "not yet looked up", `image: null` means "looked up, no image found" (so we don't re-query every run). Note this is the inverse of the LLM cache's `llmScore == null` ("needs rating") convention — don't copy that pattern here. A `--refresh-images` flag (parallel to `--refresh`) forces re-fetch.
- Throttled (~150–250ms/call, as elsewhere). ~187+ film/tv lookups → a couple of minutes. TMDB free tier easily covers this.

### `works.json` new field

Add one `image` field per work (additive; existing fields unchanged):

```jsonc
// TMDB (film/tv):
"image": { "source": "tmdb", "tmdbId": 27205, "tmdbType": "movie", "posterPath": "/oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg" }
// Wikipedia (book):
"image": { "source": "wikipedia", "url": "https://upload.wikimedia.org/.../A_Song...jpg", "w": 256, "h": 390 }
// no image:
"image": null
```

Storing `tmdbId`/`posterPath` (not a baked URL) lets the frontend build a responsive `srcset` and lets the curator audit matches.

### Overrides — `works-overrides.json`

Extend the existing override plumbing (keyed by `workId`) with image controls, for the wrong-match cases (the disambiguation gotcha hits images too):

```jsonc
"some-film-film":  { "image": { "tmdbId": 12345 } },  // force a specific TMDB match
"another-work-tv": { "image": null }                   // force the monogram (suppress a bad image)
```

The override path runs in the image phase and skips the TMDB/Wikipedia lookup, exactly like the existing `annualViews`/`wikiTitle` overrides.

### Env

New `TMDB_API_KEY` (v3 API key) in `.env.local`. **Action item for the owner:** free signup at themoviedb.org → Settings → API → v3 key. If the key is absent, the image phase logs a warning and skips (like the LLM phase without `GEMINI_API_KEY`), so the build still works — cards just fall back to monogram/Wikipedia.

## Rendering layer — `ExplorePage.tsx`

### `RecThumb` rewrite

- Frame: `aspect-video` → **`aspect-[2/3]`** portrait. Update `CardSkeleton` to match.
- Read the work's `image` (plumbed through `getMentionsNormalized()` in `src/lib/firestore.ts`, alongside `mediaType`/`title`).
- **TMDB** → full-bleed `<img>` with `srcset` at TMDB widths `w342 / w500 / w780` (`https://image.tmdb.org/t/p/{w}{posterPath}`) and `sizes` matching the card's responsive column width; `object-fit: cover` + strong mask.
- **Wikipedia / under-sized** (`w < FULLBLEED_MIN_W`) → native-size centered (`max-width: {w}px`, never upscaled) on the per-type tint + light mask.
- **null** → monogram (existing `monogram()` logic) on the per-type tint + light mask.
- `onError` → swap to monogram (handles dead Wikipedia/TMDB URLs). `loading="lazy"`, `decoding="async"`.
- `FULLBLEED_MIN_W`: a constant (~**400px**) — comfortably above Wikipedia's ~280px ceiling and below TMDB's w500, so source falls out naturally by size while still honoring "any under-sized image."

### Responsive resolution

TMDB `srcset` + `sizes` lets each device pick the right width (the owner's "scalable to resolution" requirement). Wikipedia covers are served at native and never upscaled, so they stay crisp at their displayed (smaller) size.

## Coverage estimate

- film 140 + tv 47 = **187** film/tv works → TMDB (likely **more**, since TMDB matches some of the 83 currently-no-Wikipedia works).
- book 33 → Wikipedia covers where present.
- other 55 + podcast 4 + any unmatched → monogram.
- Net: most film/tv/book cards get real art; the rest a clean monogram. No broken images.

## Attribution

TMDB terms require crediting the source and not implying endorsement. Add a small line to the desktop footer (the `hidden sm:block` footer in `App.tsx`): _"Film & TV artwork from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB."_

## Risks & mitigations

- **Wrong TMDB match** (no year to disambiguate, popularity-only): mitigated by the `works-overrides.json` image override (`tmdbId` or `image: null`). Audit after the first enrichment run.
- **TMDB key missing / rate limits**: phase degrades gracefully (warn + skip), build unaffected.
- **Taller cards** (2:3 vs 16:9) change `ExplorePage` grid rhythm: acceptable; grid stays 1/2/3 columns.
- **`firestore.ts` is the data plumbing** (misnamed; reads static JSON) — the `image` field must be threaded through `getMentionsNormalized()`.

## Action items

1. **Owner:** obtain a free TMDB v3 API key, add `TMDB_API_KEY` to `.env.local`.
2. Implement the TMDB image phase in `enrich-works.ts` (+ `--refresh-images`).
3. Thread `image` through `src/lib/firestore.ts`.
4. Rewrite `RecThumb` / `CardSkeleton` in `ExplorePage.tsx`; remove overlay label.
5. Add TMDB attribution to the footer.
6. Run enrichment, audit matches, add overrides as needed.
7. Update `CLAUDE.md` (Pipeline → shipped; Decisions: TMDB-for-images; Gotchas: TMDB wrong-match overrides).
