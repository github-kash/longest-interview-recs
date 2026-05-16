import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

async function findVideoId() {
  const response = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: "What is the YouTube video ID for the first episode of 'The Longest Interview' by The Coffee Club (CCT)? Who was the guest?",
    config: {
      tools: [{ googleSearch: {} }],
    },
  });

  console.log(response.text);
}

findVideoId().catch(console.error);
