import { db } from "../db/index.js";
import { conversations, messages } from "../db/schema.js";
import { eq, desc } from "drizzle-orm";
import { ai, CHAT_MODELS } from "../gemini.js";
import { retrieveContext } from "../rag.js";
import { buildSystemPrompt } from "../prompts/system.js";

export async function createConversation(req, res) {
  const { title } = req.body;
  if (!title || typeof title !== "string" || !title.trim()) {
    return res.status(400).json({ error: "title is required" });
  }
  try {
    const [conv] = await db.insert(conversations).values({ title: title.trim() }).returning();
    res.status(201).json(conv);
  } catch (err) {
    console.error("createConversation error:", err.message);
    res.status(500).json({ error: "Failed to create conversation" });
  }
}

export async function listConversations(_req, res) {
  try {
    const all = await db.select().from(conversations).orderBy(desc(conversations.createdAt));
    res.json(all);
  } catch (err) {
    console.error("listConversations error:", err.message);
    res.status(500).json({ error: "Failed to fetch conversations" });
  }
}

export async function getConversation(req, res) {
  const id = Number(req.params.id);
  if (!id || isNaN(id)) return res.status(400).json({ error: "Invalid conversation id" });
  try {
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, id));
    if (!conv) return res.status(404).json({ error: "Conversation not found" });
    const msgs = await db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(messages.createdAt);
    res.json({ ...conv, messages: msgs });
  } catch (err) {
    console.error("getConversation error:", err.message);
    res.status(500).json({ error: "Failed to fetch conversation" });
  }
}

export async function deleteConversation(req, res) {
  const id = Number(req.params.id);
  if (!id || isNaN(id)) return res.status(400).json({ error: "Invalid conversation id" });
  try {
    const [deleted] = await db.delete(conversations).where(eq(conversations.id, id)).returning();
    if (!deleted) return res.status(404).json({ error: "Conversation not found" });
    res.json({ success: true });
  } catch (err) {
    console.error("deleteConversation error:", err.message);
    res.status(500).json({ error: "Failed to delete conversation" });
  }
}

export async function handleStreamMessage(req, res) {
  const id = Number(req.params.id);
  if (!id || isNaN(id)) return res.status(400).json({ error: "Invalid conversation id" });

  const { content } = req.body;
  if (!content || typeof content !== "string" || !content.trim()) {
    return res.status(400).json({ error: "content is required" });
  }

  const trimmed = content.trim();

  try {
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, id));
    if (!conv) return res.status(404).json({ error: "Conversation not found" });

    await db.insert(messages).values({ conversationId: id, role: "user", content: trimmed });

    const history = await db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(messages.createdAt);

    const geminiHistory = history.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

    const context = await retrieveContext(trimmed);
    const systemPrompt = buildSystemPrompt(context);

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    let fullResponse = "";

    for (const model of CHAT_MODELS) {
      try {
        const stream = await ai.models.generateContentStream({
          model,
          contents: geminiHistory,
          config: { maxOutputTokens: 8192, systemInstruction: systemPrompt },
        });

        for await (const chunk of stream) {
          const text = chunk.text;
          if (text) {
            fullResponse += text;
            res.write(`data: ${JSON.stringify({ content: text })}\n\n`);
          }
        }

        await db.insert(messages).values({ conversationId: id, role: "assistant", content: fullResponse });
        res.write(`data: ${JSON.stringify({ done: true, conversationId: id })}\n\n`);
        res.end();
        return;
      } catch (err) {
        const msg = String(err?.message || "");
        const retryable =
          err?.status === 429 || err?.status === 503 || err?.status === 404 ||
          msg.includes("RESOURCE_EXHAUSTED") || msg.includes("UNAVAILABLE") || msg.includes("NOT_FOUND");
        console.error(`Model ${model} error:`, msg);
        fullResponse = "";
        if (retryable) continue;
        res.write(`data: ${JSON.stringify({ error: "AI service error. Please try again." })}\n\n`);
        res.end();
        return;
      }
    }

    res.write(`data: ${JSON.stringify({ error: "AI is temporarily busy. Please try again." })}\n\n`);
    res.end();
  } catch (err) {
    console.error("handleStreamMessage error:", err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: "Internal server error" });
    } else {
      res.write(`data: ${JSON.stringify({ error: "Unexpected error occurred." })}\n\n`);
      res.end();
    }
  }
}
