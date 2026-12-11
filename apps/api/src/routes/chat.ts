import { Router } from 'express';
import { ChatRequestSchema } from '@tracedocs/shared';
import { getDb } from '../db/schema.js';
import { requireAuth, type AuthenticatedRequest } from '../auth/middleware.js';
import { getProviderStatus } from '../llm/provider.js';
import { extractProviderOverride } from './documents.js';
import {
  askGroundedQuestion,
  deleteUserConversation,
  getConversationMessages,
  listUserConversations,
} from '../services/chatService.js';

const router = Router();
router.use(requireAuth);

router.get('/provider', (req: AuthenticatedRequest, res) => {
  res.json(getProviderStatus(extractProviderOverride(req)));
});

router.get('/conversations', (req: AuthenticatedRequest, res) => {
  const conversations = listUserConversations(getDb(), req.user!.sub);
  res.json({ conversations });
});

router.get('/conversations/:id/messages', (req: AuthenticatedRequest, res) => {
  const data = getConversationMessages(getDb(), req.user!.sub, String(req.params.id));
  if (!data) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }
  res.json(data);
});

router.delete('/conversations/:id', (req: AuthenticatedRequest, res) => {
  const deleted = deleteUserConversation(getDb(), req.user!.sub, String(req.params.id));
  if (!deleted) {
    res.status(404).json({ error: 'Conversation not found' });
    return;
  }
  res.json({ ok: true });
});

router.post('/ask', async (req: AuthenticatedRequest, res, next) => {
  try {
    const parsed = ChatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid chat request' });
      return;
    }

    const result = await askGroundedQuestion(getDb(), {
      userId: req.user!.sub,
      conversationId: parsed.data.conversationId,
      question: parsed.data.question,
      documentIds: parsed.data.documentIds,
      providerOverride: extractProviderOverride(req),
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
