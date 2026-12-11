import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { migrate, setDbForTesting } from '../db/schema.js';
import { config } from '../config.js';
import { parsePdfBuffer } from '../ingest/pdfParser.js';
import { chunkExtractedBlocks } from '../ingest/chunker.js';
import {
  deleteUserDocumentHard,
  getCitationChunkForUser,
  getUserDocument,
  ingestUploadedDocument,
  listUserDocuments,
} from '../services/documentService.js';
import { retrieveActiveEvidence } from '../rag/hybridSearch.js';

/**
 * Generates a valid multi-page binary PDF in memory with explicit X/Y text positioning
 * so we can test coordinate-based table reconstruction end-to-end with pdfjs-dist.
 */
function buildSyntheticTablePdf(): Buffer {
  const page1Stream = [
    'BT',
    '/F1 16 Tf 50 750 Td (1. Service Level Agreement) Tj',
    'ET',
    'BT',
    '/F1 10 Tf 50 720 Td (This agreement governs uptime guarantees and service credits.) Tj',
    'ET',
    // Table header row at y = 680
    'BT /F1 10 Tf 50 680 Td (Plan Tier) Tj ET',
    'BT /F1 10 Tf 200 680 Td (Monthly Fee) Tj ET',
    'BT /F1 10 Tf 350 680 Td (Uptime SLA) Tj ET',
    // Table data row 1 at y = 660
    'BT /F1 10 Tf 50 660 Td (Starter) Tj ET',
    'BT /F1 10 Tf 200 660 Td ($490) Tj ET',
    'BT /F1 10 Tf 350 660 Td (99.5%) Tj ET',
    // Table data row 2 at y = 640
    'BT /F1 10 Tf 50 640 Td (Enterprise) Tj ET',
    'BT /F1 10 Tf 200 640 Td ($2,400) Tj ET',
    'BT /F1 10 Tf 350 640 Td (99.99%) Tj ET',
  ].join('\n');

  const page2Stream = [
    'BT /F1 16 Tf 50 750 Td (2. Termination Clause) Tj ET',
    'BT /F1 10 Tf 50 720 Td (Either party may terminate with 60 days written notice.) Tj ET',
  ].join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `6 0 obj\n<< /Length ${Buffer.byteLength(page1Stream, 'utf8')} >>\nstream\n${page1Stream}\nendstream\nendobj\n`,
    `7 0 obj\n<< /Length ${Buffer.byteLength(page2Stream, 'utf8')} >>\nstream\n${page2Stream}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

describe('TraceDocs RAG Pipeline & Security Invariants', () => {
  let db: DatabaseSync;
  let tempDir: string;
  let origDataDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracedocs-test-'));
    origDataDir = config.dataDir;
    config.dataDir = tempDir;
    fs.mkdirSync(config.uploadsDir, { recursive: true });

    db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    migrate(db);
    setDbForTesting(db);

    // Ensure tests never hit external paid APIs
    delete process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OLLAMA_BASE_URL;
  });

  afterEach(() => {
    setDbForTesting(null);
    db.close();
    config.dataDir = origDataDir;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function createTestUser(email: string): string {
    const id = crypto.randomUUID();
    db.prepare(
      'INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, email, 'Test User', 'hash', new Date().toISOString());
    return id;
  }

  it('reconstructs multi-column PDF tables into Markdown tables with page numbers', async () => {
    const pdfBuf = buildSyntheticTablePdf();
    const parsed = await parsePdfBuffer(pdfBuf);

    assert.equal(parsed.pageCount, 2);
    assert.ok(parsed.tableCount >= 1, 'Expected at least 1 reconstructed PDF table');

    const tableBlock = parsed.blocks.find((b) => b.type === 'table');
    assert.ok(tableBlock, 'Expected a table block in parsed PDF');
    assert.equal(tableBlock.pageStart, 1);
    assert.match(tableBlock.content, /\| Plan Tier \| Monthly Fee \| Uptime SLA \|/);
    assert.match(tableBlock.content, /\| Enterprise \| \$2,400 \| 99\.99% \|/);

    const chunks = chunkExtractedBlocks(parsed.blocks);
    const tableChunk = chunks.find((c) => c.chunkType === 'table');
    assert.ok(tableChunk, 'Expected table chunk');
    assert.equal(tableChunk.sectionHeading, '1. Service Level Agreement');
  });

  it('preserves Markdown table headers when splitting oversized tables', () => {
    const rows = Array.from({ length: 90 }, (_, idx) => `| Item-${idx + 1} | $${(idx + 1) * 100} | Active |`);
    const hugeTable = ['| Item | Amount | Status |', '| --- | --- | --- |', ...rows].join('\n');

    const chunks = chunkExtractedBlocks([
      {
        type: 'table',
        content: hugeTable,
        pageStart: 3,
        pageEnd: 4,
        sectionHeading: 'Pricing Annex',
      },
    ]);

    assert.ok(chunks.length >= 2, 'Expected large table to split into multiple chunks');
    for (const chunk of chunks) {
      assert.equal(chunk.chunkType, 'table');
      assert.match(chunk.content, /\| Item \| Amount \| Status \|/);
    }
  });

  it('enforces strict multi-tenant isolation across retrieval, listing, and chunk lookup', async () => {
    const userA = createTestUser('alice@example.com');
    const userB = createTestUser('bob@example.com');

    const secretDoc = await ingestUploadedDocument(db, {
      userId: userA,
      buffer: Buffer.from(
        '# Confidential Acquisition\nProject Nightingale acquisition cap is $42,500,000.',
        'utf8'
      ),
      originalFilename: 'nightingale-secret.md',
      mimeType: 'text/markdown',
    });

    // User B must not see User A's document in listing or detail lookup
    assert.equal(listUserDocuments(db, userB).length, 0);
    assert.equal(getUserDocument(db, userB, secretDoc.document.id), null);

    // User B retrieval must return zero passages even when querying exact secret phrase
    const bobRetrieval = await retrieveActiveEvidence(db, {
      userId: userB,
      question: 'What is the Project Nightingale acquisition cap?',
    });
    assert.equal(bobRetrieval.passages.length, 0);
    assert.equal(bobRetrieval.corpusSummaries.length, 0);

    // User B cannot fetch User A's chunk directly
    const aliceChunks = db
      .prepare('SELECT id FROM chunks WHERE user_id = ?')
      .all(userA) as Array<{ id: string }>;
    assert.ok(aliceChunks.length > 0);
    assert.equal(getCitationChunkForUser(db, userB, aliceChunks[0].id), null);
  });

  it('supersedes old versions atomically so answers never come from stale versions', async () => {
    const userId = createTestUser('versioned@example.com');

    const v1 = await ingestUploadedDocument(db, {
      userId,
      buffer: Buffer.from(
        '# Refund Policy\nCustomers receive a 14-day full refund window.',
        'utf8'
      ),
      originalFilename: 'refund-policy.md',
      mimeType: 'text/markdown',
    });
    assert.equal(v1.document.activeVersion?.versionNumber, 1);

    const v2 = await ingestUploadedDocument(db, {
      userId,
      buffer: Buffer.from(
        '# Refund Policy\nCustomers receive a 45-day full refund window with zero restocking fee.',
        'utf8'
      ),
      originalFilename: 'refund-policy.md',
      mimeType: 'text/markdown',
    });

    assert.equal(v2.supersededVersionNumber, 1);
    assert.equal(v2.document.activeVersion?.versionNumber, 2);
    assert.equal(v2.document.versions.length, 2);

    const oldVer = v2.document.versions.find((v) => v.versionNumber === 1);
    assert.equal(oldVer?.status, 'superseded');

    // Retrieval for "14-day" must NOT match the superseded v1 text
    const staleSearch = await retrieveActiveEvidence(db, {
      userId,
      question: '14-day refund window',
    });
    for (const p of staleSearch.passages) {
      assert.equal(p.versionNumber, 2);
      assert.doesNotMatch(p.content, /14-day/);
    }

    const activeSearch = await retrieveActiveEvidence(db, {
      userId,
      question: 'What is the refund window?',
    });
    assert.ok(activeSearch.passages.length >= 1);
    assert.equal(activeSearch.passages[0].versionNumber, 2);
    assert.match(activeSearch.passages[0].content, /45-day/);
  });

  it('performs hard cascading deletion leaving zero DB, FTS, citation, or disk remnants', async () => {
    const userId = createTestUser('delete@example.com');
    const uploaded = await ingestUploadedDocument(db, {
      userId,
      buffer: Buffer.from('# Vault Key\nThe emergency override code is ALPHA-9912.', 'utf8'),
      originalFilename: 'override.md',
      mimeType: 'text/markdown',
    });

    const docId = uploaded.document.id;
    const uploadDir = path.join(config.uploadsDir, userId, docId);
    assert.equal(fs.existsSync(uploadDir), true, 'Expected uploaded file directory on disk');

    // Simulate a saved citation snapshot referencing this document
    const convId = crypto.randomUUID();
    const msgId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(convId, userId, 'Test', now, now);
    db.prepare(
      'INSERT INTO messages (id, conversation_id, user_id, role, content, abstained, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
    ).run(msgId, convId, userId, 'assistant', 'Code is ALPHA-9912 [1]', now);
    db.prepare(
      `INSERT INTO message_citations (
        id, message_id, user_id, citation_index, chunk_id, document_id, document_title,
        version_id, version_number, page_start, page_end, section_heading, chunk_type,
        excerpt, relevance_score
      ) VALUES (?, ?, ?, 1, 'c1', ?, 'override', 'v1', 1, 1, 1, 'Vault Key', 'text', 'ALPHA-9912', 0.9)`
    ).run(crypto.randomUUID(), msgId, userId, docId);

    const deleted = deleteUserDocumentHard(db, userId, docId);
    assert.equal(deleted, true);

    assert.equal(
      (db.prepare('SELECT COUNT(*) AS c FROM documents WHERE id = ?').get(docId) as { c: number }).c,
      0
    );
    assert.equal(
      (db.prepare('SELECT COUNT(*) AS c FROM document_versions WHERE document_id = ?').get(docId) as { c: number }).c,
      0
    );
    assert.equal(
      (db.prepare('SELECT COUNT(*) AS c FROM chunks WHERE document_id = ?').get(docId) as { c: number }).c,
      0
    );
    assert.equal(
      (db.prepare('SELECT COUNT(*) AS c FROM chunks_fts WHERE document_id = ?').get(docId) as { c: number }).c,
      0
    );
    assert.equal(
      (db.prepare('SELECT COUNT(*) AS c FROM message_citations WHERE document_id = ?').get(docId) as { c: number }).c,
      0
    );
    assert.equal(fs.existsSync(uploadDir), false, 'Expected uploaded directory to be purged from disk');
  });

  it('abstains before synthesis when query has no grounded overlap in active documents', async () => {
    const userId = createTestUser('abstain@example.com');
    await ingestUploadedDocument(db, {
      userId,
      buffer: Buffer.from('# Office Travel Policy\nEconomy flights are reimbursed up to $600.', 'utf8'),
      originalFilename: 'travel.md',
      mimeType: 'text/markdown',
    });

    const unrelated = await retrieveActiveEvidence(db, {
      userId,
      question: 'What is the atomic mass of plutonium isotopes in nuclear reactors?',
    });
    assert.equal(unrelated.passages.length, 0);
  });
});
