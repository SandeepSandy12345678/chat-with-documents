import { Router, type Request } from 'express';
import multer from 'multer';
import { config } from '../config.js';
import { getDb } from '../db/schema.js';
import { requireAuth, type AuthenticatedRequest } from '../auth/middleware.js';
import {
  deleteUserDocumentHard,
  getCitationChunkForUser,
  getUserDocument,
  getUserDocumentPreview,
  ingestUploadedDocument,
  listUserDocuments,
} from '../services/documentService.js';
import type { ProviderOverride } from '../llm/provider.js';

const router = Router();
router.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.maxUploadBytes,
  },
});

export function extractProviderOverride(req: Request): ProviderOverride | undefined {
  const provider = req.header('x-llm-provider')?.trim().toLowerCase();
  const apiKey = req.header('x-llm-api-key')?.trim();
  const model = req.header('x-llm-model')?.trim();
  const baseUrl = req.header('x-llm-base-url')?.trim();

  if (!provider && !apiKey && !model && !baseUrl) return undefined;
  if (provider === 'openai' || provider === 'gemini' || provider === 'ollama') {
    return { provider, apiKey, model, baseUrl };
  }
  return undefined;
}

router.get('/', (req: AuthenticatedRequest, res) => {
  const documents = listUserDocuments(getDb(), req.user!.sub);
  res.json({ documents });
});

router.get('/chunks/:chunkId', (req: AuthenticatedRequest, res) => {
  const chunk = getCitationChunkForUser(getDb(), req.user!.sub, String(req.params.chunkId));
  if (!chunk) {
    res.status(404).json({ error: 'Source chunk not found' });
    return;
  }
  res.json({ chunk });
});

router.get('/:id', (req: AuthenticatedRequest, res) => {
  const doc = getUserDocument(getDb(), req.user!.sub, String(req.params.id));
  if (!doc) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  res.json({ document: doc });
});

router.get('/:id/preview', (req: AuthenticatedRequest, res) => {
  const preview = getUserDocumentPreview(getDb(), req.user!.sub, String(req.params.id));
  if (!preview) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  res.json(preview);
});

router.post('/upload', upload.single('file'), async (req: AuthenticatedRequest, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Please attach a document file under field "file".' });
      return;
    }

    const titleOverride =
      typeof req.body?.title === 'string' ? req.body.title : undefined;
    const replaceDocumentId =
      typeof req.body?.replaceDocumentId === 'string' && req.body.replaceDocumentId.trim()
        ? req.body.replaceDocumentId.trim()
        : undefined;

    const result = await ingestUploadedDocument(getDb(), {
      userId: req.user!.sub,
      buffer: req.file.buffer,
      originalFilename: req.file.originalname,
      mimeType: req.file.mimetype,
      titleOverride,
      replaceDocumentId,
      providerOverride: extractProviderOverride(req),
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', (req: AuthenticatedRequest, res) => {
  const deleted = deleteUserDocumentHard(getDb(), req.user!.sub, String(req.params.id));
  if (!deleted) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  res.json({ ok: true, deletedDocumentId: req.params.id });
});

export default router;
