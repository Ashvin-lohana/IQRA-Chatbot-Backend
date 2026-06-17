import "dotenv/config";
import { db } from "./db/index.js";
import { knowledgeChunks } from "./db/schema.js";
import { generateEmbedding } from "./gemini.js";

function cosineSimilarity(a, b) {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function tokenize(text) {
  return text.toLowerCase().replace(/[^\w\s]/g, " ").split(/\s+/).filter((t) => t.length > 2);
}

const STOP_WORDS = new Set([
  "the", "and", "for", "are", "was", "were", "with", "this", "that",
  "from", "they", "have", "has", "had", "will", "would", "could", "should",
  "which", "what", "when", "where", "how", "also", "into", "its", "not",
  "all", "any", "can", "but", "more", "than", "about", "each", "their",
]);

function keywordScore(queryTokens, chunk) {
  const titleToks = tokenize(chunk.title).filter((t) => !STOP_WORDS.has(t));
  const contentToks = tokenize(chunk.content).filter((t) => !STOP_WORDS.has(t));
  const topicToks = tokenize(chunk.topic).filter((t) => !STOP_WORDS.has(t));
  const all = new Set([...titleToks, ...contentToks, ...topicToks]);
  let score = 0;
  for (const qt of queryTokens) {
    if (titleToks.some((t) => t.includes(qt) || qt.includes(t))) score += 4;
    else if (topicToks.some((t) => t.includes(qt) || qt.includes(t))) score += 2;
    else if (all.has(qt)) score += 1;
    else score += Math.min(contentToks.filter((t) => t.includes(qt) || qt.includes(t)).length * 0.5, 2);
  }
  const coverage = queryTokens.filter((qt) =>
    all.has(qt) || [...all].some((t) => t.includes(qt) || qt.includes(t))
  ).length / (queryTokens.length || 1);
  return score * (1 + coverage);
}

export async function retrieveContext(query, topK = 6) {
  let chunks;
  try {
    chunks = await db.select().from(knowledgeChunks);
  } catch {
    return "";
  }
  if (!chunks.length) return "";

  const hasEmbeddings = chunks.some((c) => c.embedding && Array.isArray(c.embedding) && c.embedding.length > 0);

  if (hasEmbeddings) {
    try {
      const queryEmb = await generateEmbedding(query);
      const scored = chunks
        .filter((c) => c.embedding && Array.isArray(c.embedding))
        .map((c) => ({ ...c, score: cosineSimilarity(queryEmb, c.embedding) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);
      if (scored.length) {
        return scored.map((c) => `[${c.topic}: ${c.title}]\n${c.content}`).join("\n\n---\n\n");
      }
    } catch {
      /* fall through to keyword search */
    }
  }

  const queryTokens = tokenize(query).filter((t) => !STOP_WORDS.has(t));
  if (!queryTokens.length) return "";

  const scored = chunks
    .map((c) => ({ ...c, score: keywordScore(queryTokens, c) }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  if (!scored.length) return "";
  return scored.map((c) => `[${c.topic}: ${c.title}]\n${c.content}`).join("\n\n---\n\n");
}
