import { Router } from "express";
import {
  createConversation,
  listConversations,
  getConversation,
  deleteConversation,
  handleStreamMessage,
} from "../controllers/chatController.js";

const router = Router();

router.get("/gemini/conversations", listConversations);
router.post("/gemini/conversations", createConversation);
router.get("/gemini/conversations/:id", getConversation);
router.delete("/gemini/conversations/:id", deleteConversation);
router.post("/gemini/conversations/:id/messages", handleStreamMessage);

export default router;
