import express from "express";
import { fileURLToPath } from "url";
import path from "path";
import fs from "fs/promises";
import { YoutubeTranscript } from "youtube-transcript/dist/youtube-transcript.esm.js";
import { GoogleGenAI, Type } from "@google/genai";
import he from "he";
import dotenv from "dotenv";
import { randomUUID } from "crypto";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE  = path.join(__dirname, "public", "data", "recommendations.json");
const ADMIN_PASS = process.env.ADMIN_PASSWORD ?? "";

// Server binds to 0.0.0.0 so it's reachable from other devices on the LAN.
// Without an admin password, mutation endpoints would be wide open to anyone
// on your Wi-Fi. Refuse to start in that state — set ADMIN_PASSWORD in .env
// (or .env.local) before running.
if (!ADMIN_PASS) {
  console.error(
    "\n  ❌  ADMIN_PASSWORD is not set.\n" +
    "      Add ADMIN_PASSWORD=something to your .env (or .env.local) before starting.\n" +
    "      The server binds to 0.0.0.0, so an empty password would let anyone on your\n" +
    "      Wi-Fi delete data or trigger Gemini API calls on your bill.\n"
  );
  process.exit(1);
}

// ── Model detection ───────────────────────────────────────────────────────

const CANDIDATE_MODELS: { id: string; label: string }[] = [
  { id: "gemini-2.5-pro",        label: "Gemini 2.5 Pro (best quality)" },
  { id: "gemini-2.5-flash",      label: "Gemini 2.5 Flash (recommended)" },
  { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash Lite (fastest)" },
  { id: "gemini-2.0-flash",      label: "Gemini 2.0 Flash" },
  { id: "gemini-2.0-flash-lite", label: "Gemini 2.0 Flash Lite" },
];

let workingModelsCache: { id: string; label: string }[] | null = null;

async function getWorkingModels() {
  if (workingModelsCache) return workingModelsCache;

  const key = process.env.GEMINI_API_KEY!;
  const results = await Promise.all(
    CANDIDATE_MODELS.map(async (m) => {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${m.id}:generateContent?key=${key}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ contents: [{ parts: [{ text: "hi" }] }] }),
          }
        );
        return res.ok ? m : null;
      } catch {
        return null;
      }
    })
  );

  workingModelsCache = results.filter(Boolean) as { id: string; label: string }[];
  console.log("Working models:", workingModelsCache.map(m => m.id).join(", "));
  return workingModelsCache;
}

// ── In-memory job tracker (for SSE progress) ─────────────────────────────

type Job = { status: "running" | "done" | "error"; message: string; result?: any; error?: string };
const jobs = new Map<string, Job>();

// ── File storage ─────────────────────────────────────────────────────────

async function readData(): Promise<{ episodes: any[] }> {
  try {
    return JSON.parse(await fs.readFile(DATA_FILE, "utf-8"));
  } catch {
    return { episodes: [] };
  }
}

async function writeData(data: any) {
  await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
  await fs.writeFile(DATA_FILE, JSON.stringify(data, null, 2));
}

// ── YouTube helpers ───────────────────────────────────────────────────────

function extractVideoId(urlOrId: string): string {
  const s = urlOrId.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(/(?:youtube\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([A-Za-z0-9_-]{11})/i);
  if (m) return m[1];
  throw new Error(`Cannot find a YouTube video ID in: "${s}"`);
}

function parseInlineJson(html: string, varName: string): any {
  const marker = `var ${varName} = `;
  const start = html.indexOf(marker);
  if (start === -1) return null;
  let depth = 0;
  for (let i = start + marker.length; i < html.length; i++) {
    if (html[i] === "{") depth++;
    else if (html[i] === "}" && --depth === 0) {
      try { return JSON.parse(html.slice(start + marker.length, i + 1)); } catch { return null; }
    }
  }
  return null;
}

async function fetchVideoMetadata(videoId: string) {
  const res = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9",
    },
  });
  if (!res.ok) throw new Error("Failed to load YouTube page");
  const html = await res.text();
  if (html.includes('class="g-recaptcha"')) throw new Error("YouTube is asking for a captcha — try again in a few minutes");
  const player = parseInlineJson(html, "ytInitialPlayerResponse");
  if (!player?.videoDetails) throw new Error("Video not found or unavailable");
  return {
    title:       player.videoDetails.title ?? "",
    description: player.videoDetails.shortDescription ?? "",
    publishedAt: player.microformat?.playerMicroformatRenderer?.publishDate ?? "",
  };
}

async function fetchTranscript(videoId: string): Promise<string | null> {
  try {
    const raw = await YoutubeTranscript.fetchTranscript(videoId);
    return raw.map((t: any) => he.decode(t.text)).join(" ");
  } catch (e) {
    console.warn("Transcript fetch failed:", e);
    return null;
  }
}

// ── Gemini extraction ─────────────────────────────────────────────────────

// Try to salvage a truncated JSON array by finding the last complete object
function recoverJsonArray(raw: string): any[] {
  // First try normal parse
  try { return JSON.parse(raw); } catch {}
  // Find the last complete '}' that closes an array element
  const trimmed = raw.trimEnd();
  const lastBrace = trimmed.lastIndexOf("}");
  if (lastBrace === -1) return [];
  try { return JSON.parse(trimmed.slice(0, lastBrace + 1) + "]"); } catch {}
  return [];
}

async function extractRecommendations(transcript: string, guestName: string, description: string, model: string) {
  const ai  = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  // Cap transcript at 150k chars (~2–3 h of speech) to keep prompt manageable
  const safeTranscript = transcript.length > 150_000 ? transcript.slice(0, 150_000) + "\n[transcript truncated]" : transcript;

  const res = await ai.models.generateContent({
    model,
    contents: `You are analyzing a full transcript from "The Longest Interview" series on Chalchitra Talks — a long-form interview show about Indian cinema, art, and culture.

Guest: ${guestName}

Your job: extract every film, book, TV show, podcast, album, play, or other creative work the guest mentions with any level of fondness, significance, or depth. Include works they:
- Explicitly recommend
- Call favorites or formative
- Were inspired or influenced by
- Discuss at meaningful length

Video description (may include timestamps / links):
${description.slice(0, 2000)}

Full transcript:
${safeTranscript}

Return a JSON array. Every item must have:
- title        (string) — name of the work
- mediaType    — "film" | "book" | "tv" | "podcast" | "music" | "other"
- creator      (string) — director / author / artist, or "" if not mentioned
- relationType — "recommended" | "favorite" | "inspired_by" | "influence" | "discussed"
- evidenceSnippet (string) — 1-2 sentences showing exactly how/why it was mentioned
- confidence   (number 0–1)

Only include items with confidence ≥ 0.6. A 2–4 hour interview should typically yield 20–60 items.`,
    config: {
      responseMimeType: "application/json",
      maxOutputTokens: 65536,
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            title:           { type: Type.STRING },
            mediaType:       { type: Type.STRING, enum: ["film","book","tv","podcast","music","other"] },
            creator:         { type: Type.STRING },
            relationType:    { type: Type.STRING, enum: ["recommended","favorite","inspired_by","influence","discussed"] },
            evidenceSnippet: { type: Type.STRING },
            confidence:      { type: Type.NUMBER },
          },
          required: ["title","mediaType","relationType","evidenceSnippet","confidence"],
        },
      },
    },
  });

  const raw = res.text ?? "";
  if (!raw) throw new Error("Gemini returned an empty response — try again or use a different model");
  const items = recoverJsonArray(raw);
  console.log(`Extracted ${items.length} items (raw response length: ${raw.length} chars)`);
  return items;
}

// Collapse duplicate recommendations within a single transcript before they
// hit disk. Gemini occasionally repeats the same work tens of times when it
// gets into a loop on a long transcript — see public/data/recommendations.json
// where Vir Das's episode had 6 works at 109× each before this guard.
function dedupRecommendations(recs: any[]): any[] {
  const norm = (t: string) => (t || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const groups = new Map<string, any[]>();
  for (const r of recs) {
    if (!r?.title) continue;
    const key = norm(r.title) + "||" + (r.mediaType || "");
    const arr = groups.get(key);
    if (arr) arr.push(r);
    else groups.set(key, [r]);
  }
  return [...groups.values()].map((arr) => {
    arr.sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
    return arr[0];
  });
}

// ── Background processing pipeline ───────────────────────────────────────

async function processVideo(jobId: string, url: string, guestName: string, model: string) {
  const set = (msg: string, extra?: Partial<Job>) =>
    jobs.set(jobId, { status: "running", message: msg, ...extra });

  try {
    const videoId = extractVideoId(url);

    set("Fetching video metadata from YouTube…");
    const metadata = await fetchVideoMetadata(videoId);

    set("Fetching transcript…");
    const transcript = await fetchTranscript(videoId);
    if (!transcript) throw new Error("No transcript available — captions may be disabled on this video");

    const kb = Math.round(transcript.length / 1000);
    set(`Transcript ready (${kb}k chars). Sending to ${model} for analysis — this takes 1–3 minutes…`);
    const rawRecs = await extractRecommendations(transcript, guestName, metadata.description, model);
    const recommendations = dedupRecommendations(rawRecs);
    if (recommendations.length < rawRecs.length) {
      console.log(`Collapsed ${rawRecs.length - recommendations.length} intra-episode duplicates (Gemini repeated the same work).`);
    }

    set(`Extracted ${recommendations.length} recommendations. Saving…`);
    const data = await readData();

    const episode = {
      id:              randomUUID(),
      videoId,
      youtubeUrl:      `https://youtube.com/watch?v=${videoId}`,
      title:           metadata.title,
      guestName,
      publishedAt:     metadata.publishedAt,
      extractedAt:     new Date().toISOString(),
      recommendations,
    };

    data.episodes.push(episode);
    await writeData(data);

    jobs.set(jobId, {
      status:  "done",
      message: `Done! Saved ${recommendations.length} recommendations from ${guestName}.`,
      result:  episode,
    });
  } catch (err: any) {
    jobs.set(jobId, { status: "error", message: "", error: err.message ?? "Unknown error" });
  }
}

// ── Express ───────────────────────────────────────────────────────────────

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "admin")));

// Tell the frontend whether a password is required + which models work
app.get("/api/config", async (_req, res) => {
  const models = await getWorkingModels();
  res.json({ requiresPassword: !!ADMIN_PASS, models });
});

// Return all stored recommendations
app.get("/api/recommendations", async (_req, res) => {
  res.json(await readData());
});

// Delete an episode and all its recommendations
app.delete("/api/episodes/:id", async (req, res) => {
  const { password } = req.body as { password?: string };
  if (password !== ADMIN_PASS) { res.status(401).json({ error: "Wrong password" }); return; }
  const data = await readData();
  data.episodes = data.episodes.filter((e: any) => e.id !== req.params.id);
  await writeData(data);
  res.json({ ok: true });
});

// Delete all recommendations of a given media type across all episodes
app.delete("/api/type/:type", async (req, res) => {
  const { password } = req.body as { password?: string };
  if (password !== ADMIN_PASS) { res.status(401).json({ error: "Wrong password" }); return; }
  const data = await readData();
  let removed = 0;
  data.episodes = data.episodes.map((ep: any) => {
    const before = (ep.recommendations || []).length;
    ep.recommendations = (ep.recommendations || []).filter((r: any) => r.mediaType !== req.params.type);
    removed += before - ep.recommendations.length;
    return ep;
  });
  // Remove episodes that now have zero recommendations
  data.episodes = data.episodes.filter((ep: any) => (ep.recommendations || []).length > 0);
  await writeData(data);
  res.json({ ok: true, removed });
});

// Kick off extraction — returns a jobId immediately
app.post("/api/extract", async (req, res) => {
  const { url, guestName, password, model } = req.body as { url?: string; guestName?: string; password?: string; model?: string };

  if (password !== ADMIN_PASS) { res.status(401).json({ error: "Wrong password" }); return; }
  if (!url || !guestName) { res.status(400).json({ error: "URL and guest name are required" }); return; }

  const working = await getWorkingModels();
  const selectedModel = (model && working.some(m => m.id === model)) ? model : working[0]?.id;
  if (!selectedModel) { res.status(503).json({ error: "No working Gemini models found. Check your GEMINI_API_KEY." }); return; }

  let videoId: string;
  try { videoId = extractVideoId(url); }
  catch (e: any) { res.status(400).json({ error: e.message }); return; }

  const data = await readData();
  if (data.episodes.some((e: any) => e.videoId === videoId)) {
    res.status(409).json({ error: "This video has already been processed — scroll down to see its recommendations." });
    return;
  }

  const jobId = randomUUID();
  jobs.set(jobId, { status: "running", message: "Starting…" });
  res.json({ jobId });

  processVideo(jobId, url, guestName, selectedModel); // fire and forget
});

// SSE stream for job progress
app.get("/api/stream/:jobId", (req, res) => {
  res.setHeader("Content-Type",  "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection",    "keep-alive");
  res.flushHeaders();

  const emit = (event: string, data: object) =>
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  emit("progress", { message: "Starting…" });

  const timer = setInterval(() => {
    const job = jobs.get(req.params.jobId);
    if (!job) { clearInterval(timer); res.end(); return; }

    if (job.status === "done") {
      emit("done", { message: job.message });
      clearInterval(timer); res.end();
    } else if (job.status === "error") {
      emit("error", { error: job.error });
      clearInterval(timer); res.end();
    } else {
      emit("progress", { message: job.message });
    }
  }, 800);

  req.on("close", () => clearInterval(timer));
});

const PORT = process.env.PORT ?? 3000;
const server = app.listen(Number(PORT), "0.0.0.0", () => {
  console.log(`\n  App running → http://localhost:${PORT}\n`);
});

server.on("error", (err: any) => {
  if (err.code === "EADDRINUSE") {
    console.error(`\n  ❌  Port ${PORT} is already in use.\n  Stop the other process first, then run npm start again.\n`);
    process.exit(1);
  } else {
    throw err;
  }
});
