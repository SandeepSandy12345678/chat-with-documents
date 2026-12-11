import dotenv from 'dotenv';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Both src/config.ts and dist/config.js live 3 directories below the repository root
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

dotenv.config({ path: path.join(REPO_ROOT, '.env') });
dotenv.config();

function resolveDataDir(): string {
  const configured = process.env.DATA_DIR ?? './data';
  return path.isAbsolute(configured)
    ? configured
    : path.resolve(REPO_ROOT, configured);
}

// Ephemeral fallback secret for zero-config local dev only; production must set JWT_SECRET.
const DEV_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

export function getJwtSecret(): Uint8Array {
  const raw = process.env.JWT_SECRET?.trim();
  if (!raw || raw.startsWith('replace-with-')) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_SECRET must be set to a secure random string in production.');
    }
    return new TextEncoder().encode(DEV_FALLBACK_SECRET);
  }
  return new TextEncoder().encode(raw);
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  appOrigin: process.env.APP_ORIGIN ?? 'http://localhost:3000',
  dataDir: resolveDataDir(),
  get uploadsDir() {
    return path.join(this.dataDir, 'uploads');
  },
  get dbPath() {
    return process.env.DB_PATH ?? path.join(this.dataDir, 'tracedocs.db');
  },
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB ?? 25) * 1024 * 1024,
  ragMinSimilarity: Number(process.env.RAG_MIN_SIMILARITY ?? 0.22),
  ragTopK: Number(process.env.RAG_TOP_K ?? 8),
};

export function ensureDataDirs(): void {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.uploadsDir, { recursive: true });
}
