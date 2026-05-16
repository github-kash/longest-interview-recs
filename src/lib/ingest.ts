import { GoogleGenAI, Type } from "@google/genai";
import { collection, addDoc, query, where, getDocs } from "firebase/firestore";
import { initFirebase } from "../firebase";

export type ProgressCallback = (msg: string) => void;

export function extractVideoId(urlOrId: string): string {
  const s = urlOrId.trim();
  // Plain 11-char video ID
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  // youtube.com/watch?v=ID, youtu.be/ID, /embed/ID, /v/ID
  const m = s.match(
    /(?:youtube\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([A-Za-z0-9_-]{11})/i
  );
  if (m) return m[1];
  throw new Error(`Cannot extract a YouTube video ID from: "${s}"`);
}

export function parseChapters(description: string): { time: number; title: string }[] {
  const chapters: { time: number; title: string }[] = [];
  const timeRegex = /(?:(\d+):)?(\d+):(\d+)/;
  for (const line of description.split("\n")) {
    const match = line.match(timeRegex);
    if (match) {
      const h = match[1] ? parseInt(match[1]) : 0;
      const m = parseInt(match[2]);
      const s = parseInt(match[3]);
      const title = line.replace(match[0], "").trim().replace(/^[-: ]+/, "");
      chapters.push({ time: h * 3600 + m * 60 + s, title });
    }
  }
  return chapters;
}

export function extractLinks(description: string): string[] {
  return description.match(/https?:\/\/[^\s]+/g) ?? [];
}

async function extractMentions(
  transcript: { text: string }[],
  guestName: string,
  description: string,
  onProgress?: ProgressCallback
): Promise<any[]> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured");

  const ai = new GoogleGenAI({ apiKey });
  const fullText = transcript.map(t => t.text).join(" ");
  const links = extractLinks(description);

  const chunks: string[] = [];
  const chunkSize = 20000;
  for (let i = 0; i < fullText.length; i += chunkSize) {
    chunks.push(fullText.substring(i, i + chunkSize));
  }

  const allMentions: any[] = [];

  for (let i = 0; i < chunks.length; i++) {
    onProgress?.(`Analyzing chunk ${i + 1} of ${chunks.length} with AI…`);
    const response = await ai.models.generateContent({
      model: "gemini-2.5-pro",
      contents: `Extract media recommendations (films, books, tv shows, podcasts) from this interview transcript chunk.
      The guest is ${guestName}.

      Also consider these links found in the video description (if relevant):
      ${links.join("\n")}

      Return a JSON array of objects with:
      - title: The name of the work.
      - mediaType: "film", "book", "tv", or "podcast".
      - creator: The author, director, or host (if mentioned).
      - relationType: "recommended", "inspired_by", "favorite", "influence", or "discussed_only".
      - evidenceSnippet: The exact sentence(s) where it was mentioned.
      - confidence: A score from 0 to 1.

      Transcript chunk:
      ${chunks[i]}`,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              mediaType: { type: Type.STRING, enum: ["film", "book", "tv", "podcast"] },
              creator: { type: Type.STRING },
              relationType: { type: Type.STRING, enum: ["recommended", "inspired_by", "favorite", "influence", "discussed_only"] },
              evidenceSnippet: { type: Type.STRING },
              confidence: { type: Type.NUMBER },
            },
            required: ["title", "mediaType", "relationType", "evidenceSnippet", "confidence"],
          },
        },
      },
    });

    try {
      const extracted = JSON.parse(response.text);
      allMentions.push(...extracted);
    } catch (e) {
      console.error(`Failed to parse Gemini response for chunk ${i}:`, e);
    }
  }

  return allMentions;
}

export async function ingest(
  videoUrlOrId: string,
  guestName: string,
  onProgress?: ProgressCallback
): Promise<void> {
  const videoId = extractVideoId(videoUrlOrId);
  onProgress?.("Fetching transcript and video metadata…");

  const res = await fetch("/api/transcript", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ videoId }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as any).error ?? `Server error (HTTP ${res.status})`);
  }

  const { metadata, transcript } = await res.json();

  if (!transcript || transcript.length === 0) {
    throw new Error("No transcript available for this video. Captions may be disabled.");
  }

  onProgress?.("Connecting to database…");
  const { db } = await initFirebase();
  if (!db) throw new Error("Firebase not initialized");

  onProgress?.("Looking up guest record…");
  const guestsRef = collection(db, "guests");
  const guestSnapshot = await getDocs(query(guestsRef, where("name", "==", guestName)));
  let guestId: string;
  if (guestSnapshot.empty) {
    const newGuest = await addDoc(guestsRef, { name: guestName, bio: "", imageUrl: "" });
    guestId = newGuest.id;
  } else {
    guestId = guestSnapshot.docs[0].id;
  }

  const episodeRef = await addDoc(collection(db, "episodes"), {
    youtubeId: videoId,
    title: metadata.title,
    guestId,
    publishedAt: metadata.publishedAt,
    description: metadata.description,
  });
  const episodeId = episodeRef.id;

  const mentions = await extractMentions(transcript, guestName, metadata.description ?? "", onProgress);

  onProgress?.(`Saving ${mentions.length} recommendations…`);

  for (const m of mentions) {
    const worksRef = collection(db, "works");
    const workSnapshot = await getDocs(
      query(worksRef, where("title", "==", m.title), where("mediaType", "==", m.mediaType))
    );
    let workId: string;
    if (workSnapshot.empty) {
      const newWork = await addDoc(worksRef, {
        title: m.title,
        mediaType: m.mediaType,
        creator: m.creator ?? "",
      });
      workId = newWork.id;
    } else {
      workId = workSnapshot.docs[0].id;
    }

    const rawRef = await addDoc(collection(db, "mentions_raw"), {
      episodeId,
      rawText: m.evidenceSnippet,
      extractionMethod: "llm",
      confidence: m.confidence,
    });

    await addDoc(collection(db, "mentions_normalized"), {
      mentionRawId: rawRef.id,
      workId,
      episodeId,
      guestId,
      relationType: m.relationType,
      evidenceSnippet: m.evidenceSnippet,
      confidence: m.confidence,
      isReviewed: false,
    });
  }

  onProgress?.(`Done! ${mentions.length} recommendations extracted and ready for review.`);
}
