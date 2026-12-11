import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { migrate, setDbForTesting } from '../db/schema.js';
import { config } from '../config.js';
import { createApp } from '../app.js';

describe('Express HTTP API Tenant Isolation & Lifecycle', () => {
  let db: DatabaseSync;
  let tempDir: string;
  let origDataDir: string;
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    delete process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OLLAMA_BASE_URL;

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracedocs-http-'));
    origDataDir = config.dataDir;
    config.dataDir = tempDir;
    fs.mkdirSync(config.uploadsDir, { recursive: true });

    db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    migrate(db);
    setDbForTesting(db);

    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    setDbForTesting(null);
    db.close();
    config.dataDir = origDataDir;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  async function signupAndGetToken(email: string, name: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, name, password: 'StrongPassword123!' }),
    });
    assert.equal(res.status, 201);
    const data = (await res.json()) as { token: string };
    return data.token;
  }

  it('rejects unauthenticated requests and isolates uploaded documents across users', async () => {
    const unauth = await fetch(`${baseUrl}/api/documents`);
    assert.equal(unauth.status, 401);

    const tokenA = await signupAndGetToken('tenant-a@example.com', 'Tenant A');
    const tokenB = await signupAndGetToken('tenant-b@example.com', 'Tenant B');

    const form = new FormData();
    form.append(
      'file',
      new Blob(['# Private SLA\nPenalty rate is $1,500 per hour of downtime.'], {
        type: 'text/markdown',
      }),
      'sla.md'
    );

    const uploadRes = await fetch(`${baseUrl}/api/documents/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: form,
    });
    assert.equal(uploadRes.status, 201);
    const uploaded = (await uploadRes.json()) as { document: { id: string } };
    const docId = uploaded.document.id;

    // Tenant B cannot view, preview, or delete Tenant A's document
    const bobList = await fetch(`${baseUrl}/api/documents`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(bobList.status, 200);
    assert.equal(((await bobList.json()) as { documents: unknown[] }).documents.length, 0);

    const bobGet = await fetch(`${baseUrl}/api/documents/${docId}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(bobGet.status, 404);

    const bobPreview = await fetch(`${baseUrl}/api/documents/${docId}/preview`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(bobPreview.status, 404);

    const bobDelete = await fetch(`${baseUrl}/api/documents/${docId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(bobDelete.status, 404);

    // Tenant A can preview and delete cleanly
    const alicePreview = await fetch(`${baseUrl}/api/documents/${docId}/preview`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(alicePreview.status, 200);

    const aliceDelete = await fetch(`${baseUrl}/api/documents/${docId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(aliceDelete.status, 200);

    const afterDelete = await fetch(`${baseUrl}/api/documents/${docId}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(afterDelete.status, 404);
  });
});
