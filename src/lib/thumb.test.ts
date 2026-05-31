import { describe, it, expect } from "vitest";
import { pickThumbTreatment, tmdbSrcSet, tmdbProfileSrcSet, FULLBLEED_MIN_W } from "./thumb";

describe("pickThumbTreatment", () => {
  it("falls back to monogram when there is no image", () => {
    expect(pickThumbTreatment(undefined)).toBe("mono");
    expect(pickThumbTreatment(null)).toBe("mono");
  });

  it("renders TMDB posters full-bleed", () => {
    expect(
      pickThumbTreatment({ source: "tmdb", tmdbId: 27205, tmdbType: "movie", posterPath: "/x.jpg" })
    ).toBe("fullbleed");
  });

  it("renders an under-sized Wikipedia cover as a native-size fill", () => {
    expect(pickThumbTreatment({ source: "wikipedia", url: "u", w: 256, h: 390 })).toBe("fill");
  });

  it("renders a large Wikipedia image (>= threshold) full-bleed", () => {
    expect(pickThumbTreatment({ source: "wikipedia", url: "u", w: FULLBLEED_MIN_W, h: 600 })).toBe("fullbleed");
  });

  it("renders TMDB person headshots full-bleed", () => {
    expect(pickThumbTreatment({ source: "tmdb-person", tmdbId: 1, profilePath: "/p.jpg" })).toBe("fullbleed");
  });

  it("renders square iTunes podcast art as a centered fill", () => {
    expect(pickThumbTreatment({ source: "itunes", url: "u", w: 600, h: 600 })).toBe("fill");
  });
});

describe("tmdbSrcSet", () => {
  it("builds a w342/w500/w780 srcset from a poster path", () => {
    expect(tmdbSrcSet("/abc.jpg")).toBe(
      "https://image.tmdb.org/t/p/w342/abc.jpg 342w, " +
        "https://image.tmdb.org/t/p/w500/abc.jpg 500w, " +
        "https://image.tmdb.org/t/p/w780/abc.jpg 780w"
    );
  });
});

describe("tmdbProfileSrcSet", () => {
  it("builds a w185/h632 srcset from a profile path", () => {
    expect(tmdbProfileSrcSet("/abc.jpg")).toBe(
      "https://image.tmdb.org/t/p/w185/abc.jpg 185w, " +
        "https://image.tmdb.org/t/p/h632/abc.jpg 421w"
    );
  });
});
