import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { DocumentDTO, DocumentVersionDTO, CitationDTO } from '@tracedocs/shared';
import { config } from '../config.js';
import { parseDocumentBuffer } from '../ingest/parsers.js';
import { chunkExtractedBlocks } from '../ingest/chunker.js';
import {
  embedTexts,
  generateDocumentBrief,
  type ProviderOverride,
} from '../llm/provider.js';

interface DocumentRow {
  id: string;
  user_id: string;
  title: string;
  normalized_key: string;
  active_version_id: string | null;
  created_at: string;
  updated_at: string;
}

interface VersionRow {
  id: string;
  document_id: string;
  user_id: string;
  version_number: number;
  original_filename: string;
  mime_type: string;
  file_size: number;
  storage_path: string;
  page_count: number;
  table_count: number;
  chunk_count: number;
  status: 'processing' | 'active' | 'superseded' | 'failed';
  summary: string | null;
  topics_json: string;
  suggested_questions_json: string;
  error_message: string | null;
  created_at: string;
}

export function normalizeDocumentKey(input: string): string {
  const base = input
    .replace(/\.[^/.]+$/, '') // strip extension
    .replace(/[-_\s]*v\d+(\.\d+)*$/i, '') // strip trailing _v2 / -v1.0
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'untitled-document';
}

function sanitizeFilename(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base || 'document.bin';
}

function toVersionDTO(row: VersionRow): DocumentVersionDTO {
  return {
    id: row.id,
    documentId: row.document_id,
    versionNumber: row.version_number,
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    fileSize: row.file_size,
    pageCount: row.page_count,
    tableCount: row.table_count,
    chunkCount: row.chunk_count,
    status: row.status,
    summary: row.summary,
    topics: JSON.parse(row.topics_json || '[]') as string[],
    suggestedQuestions: JSON.parse(row.suggested_questions_json || '[]') as string[],
    errorMessage: row.error_message,
    createdAt: row.created_at,
  };
}

export function listUserDocuments(db: DatabaseSync, userId: string): DocumentDTO[] {
  const docs = db
    .prepare(
      'SELECT * FROM documents WHERE user_id = ? ORDER BY updated_at DESC'
    )
    .all(userId) as unknown as DocumentRow[];

  const versions = db
    .prepare(
      'SELECT * FROM document_versions WHERE user_id = ? ORDER BY version_number DESC'
    )
    .all(userId) as unknown as VersionRow[];

  const versionsByDoc = new Map<string, DocumentVersionDTO[]>();
  for (const v of versions) {
    const list = versionsByDoc.get(v.document_id) ?? [];
    list.push(toVersionDTO(v));
    versionsByDoc.set(v.document_id, list);
  }

  return docs.map((d) => {
    const docVersions = versionsByDoc.get(d.id) ?? [];
    const activeVersion = docVersions.find((v) => v.id === d.active_version_id) ?? null;
    return {
      id: d.id,
      title: d.title,
      normalizedKey: d.normalized_key,
      activeVersionId: d.active_version_id,
      activeVersion,
      versions: docVersions,
      createdAt: d.created_at,
      updatedAt: d.updated_at,
    };
  });
}

export function getUserDocument(
  db: DatabaseSync,
  userId: string,
  documentId: string
): DocumentDTO | null {
  const doc = db
    .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
    .get(documentId, userId) as DocumentRow | undefined;
  if (!doc) return null;

  const versions = db
    .prepare(
      'SELECT * FROM document_versions WHERE document_id = ? AND user_id = ? ORDER BY version_number DESC'
    )
    .all(documentId, userId) as unknown as VersionRow[];

  const versionDTOs = versions.map(toVersionDTO);
  return {
    id: doc.id,
    title: doc.title,
    normalizedKey: doc.normalized_key,
    activeVersionId: doc.active_version_id,
    activeVersion: versionDTOs.find((v) => v.id === doc.active_version_id) ?? null,
    versions: versionDTOs,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

export function getUserDocumentPreview(
  db: DatabaseSync,
  userId: string,
  documentId: string
): {
  document: DocumentDTO;
  chunks: Array<{
    id: string;
    chunkIndex: number;
    pageStart: number;
    pageEnd: number;
    sectionHeading: string | null;
    chunkType: string;
    content: string;
  }>;
} | null {
  const doc = getUserDocument(db, userId, documentId);
  if (!doc || !doc.activeVersionId) return null;

  const rows = db
    .prepare(
      `SELECT id, chunk_index, page_start, page_end, section_heading, chunk_type, content
       FROM chunks
       WHERE user_id = ? AND document_id = ? AND version_id = ? AND is_active = 1
       ORDER BY chunk_index ASC`
    )
    .all(userId, documentId, doc.activeVersionId) as Array<{
    id: string;
    chunk_index: number;
    page_start: number;
    page_end: number;
    section_heading: string | null;
    chunk_type: string;
    content: string;
  }>;

  return {
    document: doc,
    chunks: rows.map((r) => ({
      id: r.id,
      chunkIndex: r.chunk_index,
      pageStart: r.page_start,
      pageEnd: r.page_end,
      sectionHeading: r.section_heading,
      chunkType: r.chunk_type,
      content: r.content,
    })),
  };
}

export async function ingestUploadedDocument(
  db: DatabaseSync,
  params: {
    userId: string;
    buffer: Buffer;
    originalFilename: string;
    mimeType: string;
    titleOverride?: string;
    replaceDocumentId?: string;
    providerOverride?: ProviderOverride;
  }
): Promise<{ document: DocumentDTO; supersededVersionNumber: number | null }> {
  const now = new Date().toISOString();
  const displayTitle =
    params.titleOverride?.trim() ||
    params.originalFilename
      .replace(/\.[^/.]+$/, '')
      .replace(/[-_\s]*v\d+(\.\d+)*$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim() ||
    params.originalFilename;
  const normalizedKey = normalizeDocumentKey(params.titleOverride?.trim() || params.originalFilename);

  let existingDoc: DocumentRow | undefined;
  if (params.replaceDocumentId) {
    existingDoc = db
      .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
      .get(params.replaceDocumentId, params.userId) as DocumentRow | undefined;
    if (!existingDoc) {
      throw new Error('Target document not found for version upload.');
    }
  } else {
    existingDoc = db
      .prepare('SELECT * FROM documents WHERE user_id = ? AND normalized_key = ?')
      .get(params.userId, normalizedKey) as DocumentRow | undefined;
  }

  const documentId = existingDoc?.id ?? crypto.randomUUID();
  const versionId = crypto.randomUUID();

  const maxVerRow = existingDoc
    ? (db
        .prepare(
          'SELECT COALESCE(MAX(version_number), 0) AS max_ver FROM document_versions WHERE document_id = ? AND user_id = ?'
        )
        .get(documentId, params.userId) as { max_ver: number })
    : { max_ver: 0 };

  const versionNumber = maxVerRow.max_ver + 1;
  const supersededVersionNumber = maxVerRow.max_ver > 0 ? maxVerRow.max_ver : null;

  // Persist raw file isolated by tenant/document/version
  const versionDir = path.join(config.uploadsDir, params.userId, documentId, versionId);
  fs.mkdirSync(versionDir, { recursive: true });
  const storagePath = path.join(versionDir, sanitizeFilename(params.originalFilename));
  fs.writeFileSync(storagePath, params.buffer);

  // Parse and chunk outside DB transaction so we don't hold a write lock during parsing/API calls
  const parsed = await parseDocumentBuffer(
    params.buffer,
    params.originalFilename,
    params.mimeType
  );
  const chunkInputs = chunkExtractedBlocks(parsed.blocks);

  if (chunkInputs.length === 0) {
    // Clean up empty upload immediately
    fs.rmSync(versionDir, { recursive: true, force: true });
    throw new Error(
      `No readable text or tables could be extracted from "${params.originalFilename}". If this is a scanned image-only PDF, please OCR it first.`
    );
  }

  const headings = Array.from(
    new Set(
      parsed.blocks
        .filter((b) => b.type === 'heading')
        .map((b) => b.content.trim())
        .filter(Boolean)
    )
  );

  const [embeddings, brief] = await Promise.all([
    embedTexts(
      chunkInputs.map((c) => c.content),
      params.providerOverride
    ),
    generateDocumentBrief(
      existingDoc?.title ?? displayTitle,
      parsed.plainPreview,
      headings,
      parsed.pageCount,
      parsed.tableCount,
      params.providerOverride
    ),
  ]);

  // Atomic commit: supersede previous version, clear old FTS entries, activate new version
  db.exec('BEGIN IMMEDIATE;');
  try {
    if (!existingDoc) {
      db.prepare(
        `INSERT INTO documents (id, user_id, title, normalized_key, active_version_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(documentId, params.userId, displayTitle, normalizedKey, versionId, now, now);
    } else {
      db.prepare(
        `UPDATE document_versions
         SET status = 'superseded'
         WHERE document_id = ? AND user_id = ? AND status = 'active'`
      ).run(documentId, params.userId);

      db.prepare(
        `UPDATE chunks
         SET is_active = 0
         WHERE document_id = ? AND user_id = ? AND is_active = 1`
      ).run(documentId, params.userId);

      db.prepare(
        `DELETE FROM chunks_fts
         WHERE document_id = ? AND user_id = ?`
      ).run(documentId, params.userId);

      db.prepare(
        `UPDATE documents
         SET active_version_id = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      ).run(versionId, now, documentId, params.userId);
    }

    const docTitle = existingDoc?.title ?? displayTitle;

    db.prepare(
      `INSERT INTO document_versions (
        id, document_id, user_id, version_number, original_filename, mime_type,
        file_size, storage_path, page_count, table_count, chunk_count, status,
        summary, topics_json, suggested_questions_json, error_message, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, NULL, ?)`
    ).run(
      versionId,
      documentId,
      params.userId,
      versionNumber,
      params.originalFilename,
      params.mimeType,
      params.buffer.length,
      storagePath,
      parsed.pageCount,
      parsed.tableCount,
      chunkInputs.length,
      brief.summary,
      JSON.stringify(brief.topics),
      JSON.stringify(brief.suggestedQuestions),
      now
    );

    const insertChunkStmt = db.prepare(
      `INSERT INTO chunks (
        id, user_id, document_id, version_id, chunk_index, page_start, page_end,
        section_heading, chunk_type, content, embedding_json, embedding_dim, is_active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    );

    const insertFtsStmt = db.prepare(
      `INSERT INTO chunks_fts (
        chunk_id, user_id, document_id, version_id, document_title, section_heading, content
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    for (let i = 0; i < chunkInputs.length; i += 1) {
      const c = chunkInputs[i];
      const vec = embeddings[i] ?? [];
      const chunkId = crypto.randomUUID();
      insertChunkStmt.run(
        chunkId,
        params.userId,
        documentId,
        versionId,
        c.chunkIndex,
        c.pageStart,
        c.pageEnd,
        c.sectionHeading,
        c.chunkType,
        c.content,
        JSON.stringify(vec),
        vec.length,
        now
      );
      insertFtsStmt.run(
        chunkId,
        params.userId,
        documentId,
        versionId,
        docTitle,
        c.sectionHeading ?? '',
        c.content
      );
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    fs.rmSync(versionDir, { recursive: true, force: true });
    throw err;
  }

  const updatedDoc = getUserDocument(db, params.userId, documentId);
  if (!updatedDoc) {
    throw new Error('Failed to retrieve newly indexed document.');
  }

  return { document: updatedDoc, supersededVersionNumber };
}

export function deleteUserDocumentHard(
  db: DatabaseSync,
  userId: string,
  documentId: string
): boolean {
  const existing = db
    .prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?')
    .get(documentId, userId) as { id: string } | undefined;

  if (!existing) return false;

  const versionPaths = db
    .prepare('SELECT storage_path FROM document_versions WHERE document_id = ? AND user_id = ?')
    .all(documentId, userId) as Array<{ storage_path: string }>;

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare('DELETE FROM chunks_fts WHERE user_id = ? AND document_id = ?').run(
      userId,
      documentId
    );
    db.prepare('DELETE FROM chunks WHERE user_id = ? AND document_id = ?').run(
      userId,
      documentId
    );
    // Remove all stored citation excerpts from this deleted document so zero content remains
    db.prepare('DELETE FROM message_citations WHERE user_id = ? AND document_id = ?').run(
      userId,
      documentId
    );
    db.prepare('DELETE FROM document_versions WHERE user_id = ? AND document_id = ?').run(
      userId,
      documentId
    );
    db.prepare('DELETE FROM documents WHERE user_id = ? AND id = ?').run(userId, documentId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  // Purge raw files and document upload directory from disk
  for (const row of versionPaths) {
    try {
      if (row.storage_path && fs.existsSync(row.storage_path)) {
        fs.rmSync(row.storage_path, { force: true });
      }
    } catch {
      // Ignore already-removed files
    }
  }

  const docUploadDir = path.join(config.uploadsDir, userId, documentId);
  try {
    if (fs.existsSync(docUploadDir)) {
      fs.rmSync(docUploadDir, { recursive: true, force: true });
    }
  } catch {
    // Ignore directory cleanup failure
  }

  return true;
}

export function getCitationChunkForUser(
  db: DatabaseSync,
  userId: string,
  chunkId: string
): CitationDTO | null {
  const row = db
    .prepare(
      `SELECT c.id AS chunk_id, c.document_id, d.title AS document_title,
              c.version_id, v.version_number, c.page_start, c.page_end,
              c.section_heading, c.chunk_type, c.content
       FROM chunks c
       JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id
       JOIN document_versions v ON v.id = c.version_id AND v.user_id = c.user_id
       WHERE c.id = ? AND c.user_id = ? AND c.is_active = 1`
    )
    .get(chunkId, userId) as
    | {
        chunk_id: string;
        document_id: string;
        document_title: string;
        version_id: string;
        version_number: number;
        page_start: number;
        page_end: number;
        section_heading: string | null;
        chunk_type: 'text' | 'table' | 'heading_context';
        content: string;
      }
    | undefined;

  if (!row) return null;

  return {
    index: 1,
    chunkId: row.chunk_id,
    documentId: row.document_id,
    documentTitle: row.document_title,
    versionId: row.version_id,
    versionNumber: row.version_number,
    pageStart: row.page_start,
    pageEnd: row.page_end,
    sectionHeading: row.section_heading,
    chunkType: row.chunk_type,
    excerpt: row.content,
    relevanceScore: 1,
  };
}
