import dotenv from 'dotenv';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import { config } from './config.js';
import { getDb } from './db/schema.js';
import authRouter from './routes/auth.js';
import documentsRouter from './routes/documents.js';
import chatRouter from './routes/chat.js';

// Load root .env when running inside apps/api workspace
dotenv.config({ path: path.resolve(process.cwd(), '..', '..', '.env') });
dotenv.config();

export function createApp() {
  const app = express();

  app.use(
    cors({
      origin: config.appOrigin,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'tracedocs-api', timestamp: new Date().toISOString() });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/chat', chatRouter);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      res.status(400).json({ error: `Upload error: ${err.message}` });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    const status = message.includes('not found') ? 404 : message.includes('No LLM provider') ? 400 : 500;
    if (status === 500) {
      console.error('[tracedocs-api] error:', err);
    }
    res.status(status).json({ error: message });
  });

  return app;
}

if (process.env.NODE_ENV !== 'test') {
  getDb();
  const app = createApp();
  app.listen(config.port, () => {
    console.log(`[tracedocs-api] listening on http://localhost:${config.port}`);
  });
}
