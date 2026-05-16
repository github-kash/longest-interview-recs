import { describe, it, expect, vi, beforeEach } from "vitest";

// Hoist mocks before any imports that depend on them
vi.mock("../firebase", () => ({
  initFirebase: vi.fn(),
}));

vi.mock("firebase/firestore", () => ({
  collection: vi.fn(() => "mock-col"),
  addDoc: vi.fn().mockResolvedValue({ id: "mock-id" }),
  query: vi.fn(() => "mock-query"),
  where: vi.fn(() => "mock-where"),
  getDocs: vi.fn().mockResolvedValue({ empty: true, docs: [] }),
}));

vi.mock("@google/genai", () => {
  // vi.fn() is constructable; arrow functions are not — this must be a regular function mock
  const GoogleGenAI = vi.fn();
  return {
    GoogleGenAI,
    Type: { ARRAY: "ARRAY", OBJECT: "OBJECT", STRING: "STRING", NUMBER: "NUMBER" },
  };
});

import { parseChapters, extractLinks, extractVideoId, ingest } from "./ingest";
import { initFirebase } from "../firebase";
import { addDoc, getDocs } from "firebase/firestore";
import { GoogleGenAI } from "@google/genai";

// ---------------------------------------------------------------------------
// extractVideoId
// ---------------------------------------------------------------------------
describe("extractVideoId", () => {
  it("returns a plain 11-char ID unchanged", () => {
    expect(extractVideoId("gx6yBl9gMZk")).toBe("gx6yBl9gMZk");
  });

  it("extracts ID from a standard watch URL", () => {
    expect(extractVideoId("https://www.youtube.com/watch?v=gx6yBl9gMZk")).toBe("gx6yBl9gMZk");
  });

  it("extracts ID from a URL with a timestamp parameter", () => {
    expect(extractVideoId("https://www.youtube.com/watch?v=gx6yBl9gMZk&t=3576s")).toBe("gx6yBl9gMZk");
  });

  it("extracts ID from a youtu.be short URL", () => {
    expect(extractVideoId("https://youtu.be/gx6yBl9gMZk")).toBe("gx6yBl9gMZk");
  });

  it("extracts ID from an embed URL", () => {
    expect(extractVideoId("https://www.youtube.com/embed/gx6yBl9gMZk")).toBe("gx6yBl9gMZk");
  });

  it("extracts ID from a URL with both v= and t= params (real-world example)", () => {
    expect(extractVideoId("https://www.youtube.com/watch?v=gx6yBl9gMZk&t=3576s")).toBe("gx6yBl9gMZk");
  });

  it("throws for an unrecognised string", () => {
    expect(() => extractVideoId("not-a-url")).toThrow("Cannot extract");
  });
});

// ---------------------------------------------------------------------------
// parseChapters
// ---------------------------------------------------------------------------
describe("parseChapters", () => {
  it("parses MM:SS timestamps", () => {
    const desc = "0:00 - Intro\n5:30 - About Cinema\n12:45 - Favorites";
    expect(parseChapters(desc)).toEqual([
      { time: 0, title: "Intro" },
      { time: 330, title: "About Cinema" },
      { time: 765, title: "Favorites" },
    ]);
  });

  it("parses HH:MM:SS timestamps", () => {
    const desc = "1:02:15 - Long section";
    expect(parseChapters(desc)).toEqual([{ time: 3735, title: "Long section" }]);
  });

  it("ignores lines without timestamps", () => {
    const desc = "Subscribe!\n0:00 - Start\nLike and share";
    expect(parseChapters(desc)).toHaveLength(1);
  });

  it("returns empty array when no timestamps present", () => {
    expect(parseChapters("No timestamps here at all")).toEqual([]);
  });

  it("strips leading dashes and colons from title", () => {
    const desc = "3:00 - : -- My Title";
    const [chapter] = parseChapters(desc);
    expect(chapter.title).toBe("My Title");
  });
});

// ---------------------------------------------------------------------------
// extractLinks
// ---------------------------------------------------------------------------
describe("extractLinks", () => {
  it("extracts HTTP and HTTPS URLs", () => {
    const desc = "Watch: https://youtube.com/abc\nOld: http://example.com/page";
    expect(extractLinks(desc)).toEqual([
      "https://youtube.com/abc",
      "http://example.com/page",
    ]);
  });

  it("returns empty array when no links present", () => {
    expect(extractLinks("Just plain text, no URLs")).toEqual([]);
  });

  it("handles multiple URLs on the same line", () => {
    const links = extractLinks("a https://a.com b https://b.com");
    expect(links).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// ingest — integration (mocked I/O)
// ---------------------------------------------------------------------------
describe("ingest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GEMINI_API_KEY = "test-key";

    // Default: Firebase initializes successfully
    vi.mocked(initFirebase).mockResolvedValue({ db: {} as any, app: {} as any, auth: {} as any });

    // Default: guest and work don't exist yet (empty snapshots)
    vi.mocked(getDocs).mockResolvedValue({ empty: true, docs: [] } as any);

    // Default: addDoc returns a fake doc ref
    vi.mocked(addDoc).mockResolvedValue({ id: "fake-id" } as any);

    // Default: Gemini returns one mention
    const mockGenerateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify([
        {
          title: "Sholay",
          mediaType: "film",
          creator: "Ramesh Sippy",
          relationType: "favorite",
          evidenceSnippet: "I absolutely love the film Sholay",
          confidence: 0.97,
        },
      ]),
    });
    vi.mocked(GoogleGenAI).mockImplementation(function () {
      return { models: { generateContent: mockGenerateContent } };
    } as any);
  });

  it("throws when /api/transcript returns an HTTP error", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: "Video not found" }),
    } as any);

    // Use a valid 11-char ID so extractVideoId passes; error comes from the server
    await expect(ingest("gx6yBl9gMZk", "Test Guest")).rejects.toThrow("Video not found");
  });

  it("throws for an unrecognisable URL/ID", async () => {
    await expect(ingest("not-valid", "Test Guest")).rejects.toThrow("Cannot extract");
  });

  it("throws when transcript is null (captions disabled)", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        metadata: { title: "Test", description: "", publishedAt: "2024-01-01" },
        transcript: null,
      }),
    } as any);

    await expect(ingest("gx6yBl9gMZk", "Test Guest")).rejects.toThrow(
      "No transcript available"
    );
  });

  it("throws when transcript is empty array", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        metadata: { title: "Test", description: "", publishedAt: "2024-01-01" },
        transcript: [],
      }),
    } as any);

    await expect(ingest("gx6yBl9gMZk", "Test Guest")).rejects.toThrow(
      "No transcript available"
    );
  });

  it("throws when GEMINI_API_KEY is missing", async () => {
    delete process.env.GEMINI_API_KEY;
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        metadata: { title: "Test", description: "", publishedAt: "2024-01-01" },
        transcript: [{ text: "some text", offset: 0, duration: 5 }],
      }),
    } as any);

    await expect(ingest("gx6yBl9gMZk", "Test Guest")).rejects.toThrow(
      "GEMINI_API_KEY is not configured"
    );
  });

  it("saves guest, episode, work, and mentions to Firestore on success", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        metadata: { title: "The Interview", description: "0:00 Intro", publishedAt: "2024-06-01" },
        transcript: [{ text: "I absolutely love the film Sholay", offset: 0, duration: 5 }],
      }),
    } as any);

    const progress: string[] = [];
    await ingest("gx6yBl9gMZk", "Test Guest", msg => progress.push(msg));

    // addDoc called for: guest, episode, work, mention_raw, mention_normalized
    expect(addDoc).toHaveBeenCalledTimes(5);
    expect(progress.some(m => m.includes("Done!"))).toBe(true);
  });

  it("reuses an existing guest instead of creating a new one", async () => {
    // First getDocs call (guests query) returns existing guest
    vi.mocked(getDocs)
      .mockResolvedValueOnce({ empty: false, docs: [{ id: "existing-guest-id" }] } as any)
      .mockResolvedValue({ empty: true, docs: [] } as any); // works query

    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        metadata: { title: "The Interview", description: "", publishedAt: "2024-06-01" },
        transcript: [{ text: "I absolutely love the film Sholay", offset: 0, duration: 5 }],
      }),
    } as any);

    await ingest("gx6yBl9gMZk", "Existing Guest");

    // addDoc called for: episode, work, mention_raw, mention_normalized (NOT guest)
    expect(addDoc).toHaveBeenCalledTimes(4);
  });

  it("reports progress via the callback", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        metadata: { title: "The Interview", description: "", publishedAt: "2024-06-01" },
        transcript: [{ text: "Some content about films", offset: 0, duration: 5 }],
      }),
    } as any);

    const progress: string[] = [];
    await ingest("gx6yBl9gMZk", "Test Guest", msg => progress.push(msg));

    expect(progress.length).toBeGreaterThan(3);
    expect(progress[0]).toContain("Fetching");
    expect(progress[progress.length - 1]).toContain("Done!");
  });
});
