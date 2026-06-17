import "dotenv/config";
import { GoogleGenAI } from "@google/genai";

if (!process.env.GEMINI_API_KEY) {
  console.warn("WARNING: GEMINI_API_KEY is not set");
}

export const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export const CHAT_MODELS = ["gemini-2.5-flash", "gemini-1.5-flash"];

export const EMBED_MODEL = "text-embedding-004";

export async function generateEmbedding(text) {
  const apiKey = process.env.GEMINI_API_KEY;
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1/models/text-embedding-004:embedContent?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "models/text-embedding-004",
        content: { parts: [{ text }] },
      }),
    }
  );
  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Embedding API error: ${response.status} ${err}`);
  }
  const data = await response.json();
  return data.embedding.values;
}
