import { Router } from "express";
import multer from "multer";
import pdf from "pdf-parse/lib/pdf-parse.js";
import { db } from "../db/index.js";
import { knowledgeChunks } from "../db/schema.js";
import { generateEmbedding } from "../gemini.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

function chunkText(text, maxLen = 800) {
  const paragraphs = text
    .split(/\n\n+/)
    .map((p) => p.replace(/\n/g, " ").trim())
    .filter((p) => p.length > 80);

  const chunks = [];
  let current = "";

  for (const para of paragraphs) {
    if (current.length + para.length + 1 > maxLen && current.length > 0) {
      chunks.push(current.trim());
      current = para;
    } else {
      current += (current ? " " : "") + para;
    }
  }

  if (current.trim().length > 80) chunks.push(current.trim());
  return chunks;
}

router.post("/knowledge/upload-pdf", upload.single("pdf"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No PDF file uploaded" });

  try {
    const pdfData = await pdf(req.file.buffer);
    const text = pdfData.text;

    if (!text || text.trim().length < 100) {
      return res.status(400).json({ error: "PDF appears to be empty or unreadable" });
    }

    const topic = ((req.body.topic || req.file.originalname.replace(/\.pdf$/i, "")).slice(0, 100));
    const baseTitle = ((req.body.title || req.file.originalname.replace(/\.pdf$/i, "")).slice(0, 200));

    const textChunks = chunkText(text);
    if (!textChunks.length) {
      return res.status(400).json({ error: "Could not extract meaningful text from PDF" });
    }

    const inserted = [];
    for (let i = 0; i < textChunks.length; i++) {
      const title = textChunks.length > 1 ? `${baseTitle} (Part ${i + 1})` : baseTitle;
      let embedding = null;
      try {
        embedding = await generateEmbedding(textChunks[i]);
      } catch {
        /* proceed without embedding */
      }
      const [chunk] = await db
        .insert(knowledgeChunks)
        .values({ topic, title, content: textChunks[i], embedding: embedding ? JSON.stringify(embedding) : null })
        .returning();
      inserted.push(chunk);
    }

    res.json({ success: true, chunks: inserted.length, topic, title: baseTitle });
  } catch (err) {
    console.error("PDF upload error:", err.message);
    res.status(500).json({ error: "Failed to process PDF: " + err.message });
  }
});

export default router;
