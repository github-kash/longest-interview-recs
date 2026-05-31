// Pure helpers for rec-card thumbnails. Kept out of ExplorePage so they can be
// unit-tested without pulling in React/motion. See the rec-card-images spec.
import type { WorkImage } from "./data";

export const TMDB_IMG = "https://image.tmdb.org/t/p";

// An image wider than this fills the 2:3 frame (object-cover). Below it, the
// image is shown at native size on a tint fill so it's never upscaled. Above
// Wikipedia's ~280px poster ceiling, below TMDB's w500 — so source falls out
// by size while still honoring "any under-sized image".
export const FULLBLEED_MIN_W = 400;

// Diagonal masks: dark anchored bottom-left, fading out toward the top-right.
export const STRONG_MASK =
  "linear-gradient(to top right, rgba(18,16,13,0.66) 0%, rgba(18,16,13,0.24) 40%, rgba(18,16,13,0) 70%)";
export const LIGHT_MASK =
  "linear-gradient(to top right, rgba(18,16,13,0.42) 0%, rgba(18,16,13,0.12) 42%, rgba(18,16,13,0) 66%)";

export type ThumbTreatment = "fullbleed" | "fill" | "mono";

// How a work's image sits in the card:
//   fullbleed → object-cover the 2:3 frame (TMDB posters, or large Wiki images)
//   fill      → native-size, centered on a tint fill (small Wikipedia covers)
//   mono      → monogram fallback (no usable image)
export function pickThumbTreatment(image?: WorkImage): ThumbTreatment {
  if (!image) return "mono";
  if (image.source === "tmdb") return "fullbleed";
  if (image.source === "tmdb-person") return "fullbleed"; // TMDB profiles are 2:3
  if (image.source === "itunes") return "fill"; // podcast art is square → centered on tint
  if (image.source === "wikipedia") return image.w >= FULLBLEED_MIN_W ? "fullbleed" : "fill";
  return "mono";
}

// Responsive srcset across TMDB's poster widths so each device pulls the right
// resolution. `sizes` is supplied at the call site to match the card column.
export function tmdbSrcSet(posterPath: string): string {
  return ["w342", "w500", "w780"].map((w) => `${TMDB_IMG}/${w}${posterPath} ${w.slice(1)}w`).join(", ");
}

// Same idea for TMDB *profile* images, which use a different set of size
// buckets than posters. `h632` is ~421px wide (2:3), so its width descriptor
// is 421w; `original` has no intrinsic width, so it's omitted from srcset.
export function tmdbProfileSrcSet(profilePath: string): string {
  return [
    `${TMDB_IMG}/w185${profilePath} 185w`,
    `${TMDB_IMG}/h632${profilePath} 421w`,
  ].join(", ");
}
