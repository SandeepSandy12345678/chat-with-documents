# CLAUDE.md — Engineering Rules & Architecture Invariants for TraceDocs

This repository was built with AI-assisted engineering. Every contributor and AI assistant must preserve these core invariants:

## 1. Product Invariants (Derived From User Requirements)
1. **Strict Grounding & Abstention**: Never answer from parametric LLM memory when retrieved user evidence is absent or insufficient. If top evidence falls below threshold or fails grounding verification, explicitly abstain (`abstained: true`) and explain why.
2. **Defense-in-Depth Multi-Tenant Privacy**: Every database query, FTS5 query, vector scan, file storage path, and citation lookup MUST filter by `user_id` at the data layer. Never rely on post-retrieval filtering or client-supplied `userId`.
3. **Version Isolation (No Stale Answers)**: Uploading a new version of a document (`version N+1`) must atomically mark prior versions `superseded`, set `chunks.is_active = 0`, and remove old chunks from `chunks_fts`. Retrieval ONLY reads `is_active = 1`.
4. **Table-Literate Ingestion**: PDFs are parsed using coordinate-aware layout reconstruction (`pdfjs-dist`) rather than naive flat text dumping. Tabular regions are emitted as Markdown tables and chunked along row boundaries with table headers preserved.
5. **Document Discovery**: Every ingested document generates an executive brief (summary, topics, table/page stats, and starter questions) so users understand files authored by others without reading them end-to-end.
6. **Hard Cascading Deletion**: Deleting a document must atomically remove its DB rows, chunk embeddings, FTS5 entries, raw file on disk, and scrubbed citation excerpt snapshots so zero derived text remains.

## 2. Stack & Conventions
- **TypeScript throughout** (`strict: true`). Shared contracts live in `packages/shared`.
- **Backend**: Express (`apps/api`) + `node:sqlite` (`DatabaseSync` with WAL mode and FTS5). Keep SQLite warning suppressed or handled cleanly; never use string interpolation in SQL.
- **Frontend**: Next.js App Router + Tailwind CSS (`apps/web`). Render Markdown + GFM tables cleanly with clickable citation badges `[1]`.
- **Secrets**: Never commit `.env` or API keys. Read config from environment variables; optionally accept per-session BYOK headers in memory only.

## 3. Verification Checklist Before Committing
- Run `npm run typecheck` across all workspaces.
- Run `npm test` (including tenant isolation, PDF table reconstruction, version superseding, and hard-delete verification).
