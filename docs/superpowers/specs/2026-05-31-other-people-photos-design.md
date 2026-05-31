# Photos for people in the "other" category — design

_Date: 2026-05-31 · Status: SHIPPED 2026-05-31 (extended to places/brands + podcasts during implementation — see note at end)_

## Summary

Rec cards for `other`-category entries that are **people** (actors, comedians, directors — the bulk of the bucket) should show the person's **photo**, in the same portrait 2:3 frame as the existing TMDB posters and Wikipedia book covers, instead of the monogram placeholder. Photos are sourced **hybrid**: a hi-res **TMDB person headshot** when available, falling back to the **Wikipedia lead image**, and finally the monogram. Whether an entry *is* a person is decided conservatively via **Wikidata `instance of` = `human` (`Q5`)** plus a name-match guard, so places, brands, games, foods, concepts, and comedy specials keep their monograms and no wrong faces appear.

This revises the original rec-card-images spec (`2026-05-31-rec-card-images-design.md`), whose Non-goals listed "images for … people (monogram — avoids the wrong-match problem, e.g. a '9/11 jokes' → bin Laden photo)". That concern is now addressed head-on by the Wikidata-confirmed, conservative, name-matched detection below: `9/11 jokes` is not a `Q5` human → it stays a monogram.

## Goals

- People in `other` get a recognizable photo, styled identically to the existing image cards.
- **Conservative**: only confirmed, name-matched humans get a photo. When unsure → monogram, never a wrong face.
- Good coverage of the Indian comedy/standup crowd central to the show (hence the Wikipedia fallback, not TMDB-only).
- Idempotent, cache-friendly enrichment; **no impact** on `annualViews` / `llmScore`.
- Wrong/missing matches fixable through the existing `works-overrides.json` mechanism.

## Non-goals

- Photos for `podcast` / `music` mediaTypes (left as monograms — sparse, out of scope this round).
- Photos for non-person `other` entries: places (Rome, New Zealand, Cherrapunji), brands/products (Airbnb, Audible, Farmley, Pilot V10), restaurants, games (Half-Life 2), concepts (Cryotherapy), specials ("Dave Chappelle specials"), quotes/posts/incidents. All keep the monogram.
- Any change to obscurity scoring or the existing film/tv/book image paths.
- Changing card size or adding genre filters — those are the next two queued features, designed separately.

## Detection — who counts as a person (conservative)

Run per `other` entry during the enrich image phase:

1. **Resolve a candidate entity.** Use the entry's existing `wikiTitle` if present; otherwise do a conservative Wikipedia search by the raw title and take the top hit.
2. **Confirm human via Wikidata.** Fetch the entity's `P31` (*instance of*) claims; treat as a person only if they include **`Q5` (human)**. This cleanly rejects cities, companies, games, foods, and concepts.
3. **Name-match guard.** The resolved entity's label must closely match our title (normalized: lowercased, punctuation/diacritics stripped, collapsed whitespace). This rejects the wrong-`wikiTitle` case — e.g. "Hollywood" currently resolves to a stray page "Hollywood Smothers"; the names don't match → monogram. (For people the title *is* the name, so requiring a name match is safe — unlike films, where "Taare Zameen Par" legitimately resolves to "Like Stars on Earth".)

Only an entry that passes all three is a "person". Everything else → `null` (monogram), exactly as today.

Wikidata/Wikipedia hosts are **not** DNS-hijacked on the curator's network (only `api.themoviedb.org` is — see CLAUDE.md), so detection works without the workaround.

## Photo source — hybrid, conservative

Once an entry is a confirmed person:

1. **TMDB first.** `GET /search/person?query=<name>`. Take the top result **only if** its `name` matches our title (same normalized comparison) **and** it has a `profile_path`. TMDB profile images are hi-res 2:3 portraits → fill the card exactly like posters.
   → `{ source: "tmdb-person", tmdbId, profilePath }`
2. **Wikipedia fallback.** If TMDB has no confident match, use the Wikipedia summary **lead image** (the same thumbnail field books already use) of the resolved page.
   → `{ source: "wikipedia", url, w, h }` (large → full-bleed; small → native-on-tint, via the existing treatment)
3. **Else** → `null` (monogram).

This yields polished hi-res cards for film-world names that TMDB knows, while still covering Indian standups (e.g. Zakir Khan, Varun Grover) who have a Wikipedia photo but may be absent from TMDB.

TMDB person calls use the existing DNS workaround (`NODE_OPTIONS="--import ./tmdb-dns-fix.mjs"`).

## Schema

`WorkImage` (in `src/lib/data.ts`) gains one variant alongside the existing poster / Wikipedia / null members:

```ts
export type WorkImage =
  | { source: "tmdb"; tmdbId: number; tmdbType: "movie" | "tv"; posterPath: string }
  | { source: "tmdb-person"; tmdbId: number; profilePath: string }   // NEW
  | { source: "wikipedia"; url: string; w: number; h: number }
  | null;
```

A distinct `source: "tmdb-person"` (rather than overloading the poster variant) keeps `posterPath` honest and lets rendering pick the right TMDB size buckets without ambiguity.

## Rendering

- **`src/lib/thumb.ts`**
  - `pickThumbTreatment()` returns `"fullbleed"` for `source === "tmdb-person"` (profiles are 2:3).
  - Add `tmdbProfileSrcSet(profilePath)` using TMDB **profile** size buckets (`w185`, `h632`, `original`) — same `TMDB_IMG` CDN base, distinct widths from the poster `srcset`.
- **`src/components/RecThumb.tsx`**
  - One new full-bleed `<img>` branch for `tmdb-person`: `src` = `h632` profile, `srcSet` = `tmdbProfileSrcSet(...)`, `object-cover`, reusing the same `STRONG_MASK` overlay and "Search" hint as posters. `object-position: center` (headshots are face-centered; the diagonal mask darkens the bottom-left, away from faces).
  - **Wikipedia person photos need no new code** — they flow through the existing `source: "wikipedia"` treatment (full-bleed if `w ≥ FULLBLEED_MIN_W`, else native-size on the `other` stone tint).

## Enrich phase

In `enrich-works.ts`, the image phase's current branch that sets `other`/`podcast`/`music` to `null` changes so that **`mediaType === "other"`** runs a new `resolvePersonImage(title, tmdbKey)`:

- Detection (Wikidata `Q5` + name-match) → if not a person, `null`.
- If a person: TMDB person search → Wikipedia lead image → `null`, per the hybrid order above.
- `podcast` / `music` continue to resolve to `null` (unchanged, out of scope).

Idempotency is preserved: only un-imaged entries are processed (missing `image` key = unprocessed; `null` = processed/no-image); `--refresh-images` re-runs. The function THROWS on network/HTTP failure (like `searchTmdb`) so a transient error leaves the entry unprocessed for retry, rather than wrongly writing `null`.

### Overrides

`works-overrides.json` (keyed by workId):

- `{"image": {"tmdbPersonId": N}}` — force a specific TMDB person. Adds a `tmdbPersonById()` helper hitting `/person/{id}` (a clean-JSON by-id endpoint, reliable even when the search path hits the proxy JSONP cache).
- `{"image": null}` — force the monogram (already supported).

The override-change detection caveat from CLAUDE.md applies (an image-only override on a cached entry is skipped if `wikiTitle` is also pinned to its current value) — so person image overrides should omit `wikiTitle`.

## Audit

After the enrichment run (mirroring the film/tv match audit):

- For every `source === "tmdb-person"` entry, fetch `/person/{id}` and flag any whose returned `name` doesn't match the title.
- Print a **coverage list**: which `other` entries became photos (TMDB vs Wikipedia) vs stayed monograms, so the curator can eyeball misses and add `tmdbPersonId` overrides where wanted.

## Testing

`src/lib/thumb.test.ts` gains:
- `pickThumbTreatment({source:"tmdb-person",…})` → `"fullbleed"`.
- `tmdbProfileSrcSet(path)` → expected `w185 / h632 / original` URL string.

(Pure functions; no network. Consistent with the existing `thumb.test.ts` suite.)

## Known limitations (documented, override-fixable)

- A confirmed person with **neither** a TMDB match **nor** a Wikipedia lead image stays a monogram. Fixable via `{"image":{"tmdbPersonId":N}}`.
- **Transliteration mismatches** can fail the conservative name guard (e.g. our "Pawan Malhotra" vs Wikipedia "Pavan Malhotra") → monogram until overridden. Acceptable trade-off for zero wrong faces.
- TMDB person search is popularity-ordered; the name-match guard + Wikidata-human gate mitigate false matches, but the post-run audit is the safety net.

## Files touched

- `src/lib/data.ts` — `WorkImage` union.
- `src/lib/thumb.ts` — treatment + `tmdbProfileSrcSet`.
- `src/components/RecThumb.tsx` — `tmdb-person` render branch.
- `enrich-works.ts` — `resolvePersonImage`, Wikidata detection, `tmdbPersonById`, "other" branch, override + audit.
- `src/lib/thumb.test.ts` — new cases.
- `public/data/works.json` — repopulated `image` for person entries (generated).
- `CLAUDE.md` — Decisions/Gotchas note.

---

## Shipped extension (2026-05-31): places/brands + podcasts

During implementation, image coverage for the `other` bucket was broadened (per owner's call) and `podcast` was added:

- **Non-person `other`** — instead of monogram-only, any `other` entry with a name-matched Wikipedia page now uses that page's **lead image**. This covers places (Rome, Cherrapunji, Shillong, New Zealand→flag), institutions (Film Heritage Foundation), concepts (Cryotherapy), and **brand logos** (Airbnb, Audible) and game covers (Half-Life 2). Implemented by generalizing `detectPerson` → `classifyOther` (returns `{ page, human }`) and `resolvePersonImage` → `resolveOtherImage` (person → headshot; else the page's lead image).
- **Podcasts** — new `{ source: "itunes"; url; w; h }` variant, sourced from the free **iTunes Search API** (`itunes.apple.com/search?entity=podcast`, no key), conservative name-match, 600px square art rendered via the "fill" treatment. `itunesPodcastImage()` in `enrich-works.ts`.
- **People miscategorized as `film`** — directors recommended as people but tagged `film` (Anurag Kashyap, Sofia Coppola, David Fincher, Billy Wilder) were getting movie posters; fixed with `{"image":{"tmdbPersonId":N}}` overrides.
- **Conservative misses fixed via override** — Zakir Khan, Varun Grover, Pawan Malhotra, Tim Dillon (disambiguation-page / transliteration cases).

**Known gaps (parked):** podcasts whose iTunes title carries a suffix (Hot Ones → "Hot Ones with Sean Evans", The Comedian's Comedian, Piers Morgan) miss the exact name-match; and people absent from both TMDB and Wikipedia (Tarang Hardikar, Mahip Singh, S.B. Strong) have no free source. See CLAUDE.md Pipeline.
