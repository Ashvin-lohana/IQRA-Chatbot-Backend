import "dotenv/config";
import { readFile } from "fs/promises";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import pkg from "pg";

const { Pool } = pkg;
const __dirname = dirname(fileURLToPath(import.meta.url));

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) throw new Error("DATABASE_URL is required in .env");

const isExternal =
  dbUrl.includes("neon.tech") || dbUrl.includes("supabase") || dbUrl.includes("sslmode=require");

const pool = new Pool({
  connectionString: dbUrl,
  ssl: isExternal ? { rejectUnauthorized: false } : false,
});

const KNOWLEDGE_DIR = join(__dirname, "../knowledge");

const KNOWLEDGE_FILES = [
  "academics.json",
  "admissions.json",
  "campuses.json",
  "career-roadmap.json",
  "contact.json",
  "examination-fyp.json",
  "fees.json",
  "programs-business.json",
  "programs-cs.json",
  "programs-other.json",
  "scholarships.json",
  "student-life.json",
  "transport-hostel.json",
  "university.json",
];

async function generateEmbedding(text) {
  const apiKey = process.env.GEMINI_API_KEY;
  try {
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
    if (!response.ok) return null;
    const data = await response.json();
    return data.embedding?.values || null;
  } catch {
    return null;
  }
}

async function seedKnowledge() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS knowledge_chunks (
        id SERIAL PRIMARY KEY,
        topic VARCHAR(100) NOT NULL,
        title VARCHAR(255) NOT NULL,
        content TEXT NOT NULL,
        embedding JSONB,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS conversations (
        id SERIAL PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL
      )
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS messages (
        id SERIAL PRIMARY KEY,
        conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role VARCHAR(20) NOT NULL,
        content TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL
      )
    `);

    const existing = await client.query("SELECT COUNT(*)::int AS count FROM knowledge_chunks");
    if (existing.rows[0].count > 0) {
      console.log(`Already seeded (${existing.rows[0].count} chunks). Run reset-db.js first to reseed.`);
      return;
    }

    let total = 0;

    for (const file of KNOWLEDGE_FILES) {
      const filePath = join(KNOWLEDGE_DIR, file);
      let data;
      try {
        const raw = await readFile(filePath, "utf-8");
        data = JSON.parse(raw);
      } catch {
        console.warn(`Skipping ${file} - not found or invalid JSON`);
        continue;
      }

      const chunks = Array.isArray(data) ? data : [data];

      for (const chunk of chunks) {
        const topic = chunk.topic || file.replace(".json", "");
        const title = chunk.title || topic;
        const content = typeof chunk.content === "string" ? chunk.content : JSON.stringify(chunk);

        if (!content || content.length < 10) continue;

        const embedding = await generateEmbedding(content);

        await client.query(
          `INSERT INTO knowledge_chunks (topic, title, content, embedding) VALUES ($1, $2, $3, $4)`,
          [topic, title, content, embedding ? JSON.stringify(embedding) : null]
        );
        total++;
        console.log(`[${total}] ${topic} / ${title}${embedding ? " ✓ embedding" : " (no embedding)"}`);
      }
    }

    console.log(`\nSeed complete! ${total} chunks loaded.`);
    if (total > 0) {
      const sample = await client.query("SELECT embedding IS NOT NULL AS has_emb FROM knowledge_chunks LIMIT 1");
      if (sample.rows[0]?.has_emb) {
        console.log("Embeddings stored. Semantic RAG is active.");
      } else {
        console.log("No embeddings stored. Keyword RAG will be used. Verify GEMINI_API_KEY starts with AIza...");
      }
    }
  } finally {
    client.release();
    await pool.end();
  }
}

seedKnowledge().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
