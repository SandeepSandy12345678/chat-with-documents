# TraceDocs — Private, Grounded Chat With Your Documents

A full-stack TypeScript RAG application built from scratch with a **Next.js + Tailwind CSS** frontend and an **Express + SQLite (`node:sqlite` + FTS5)** backend.

TraceDocs was designed directly around six real-world user requirements:
1. **Verify or Abstain**: *"I make real decisions based on these answers. A wrong answer is worse than no answer, and I need to see where each answer came from."*
   - Structured JSON synthesis with inline claim citations (`[1]`, `[2]`), server-side validation that strips any out-of-range citation IDs, pre-LLM + post-LLM abstention gates, and an interactive **Source Evidence Inspector** showing document, version, page, section heading, and verbatim table/text excerpt.
2. **Strict Multi-Tenant Privacy**: *"My documents are private. Nobody else should ever see them, or anything taken from them."*
   - `scrypt` password hashing with per-user salts + timing-safe comparison, `httpOnly` signed JWT sessions, tenant-scoped disk paths (`data/uploads/<userId>/...`), and mandatory `WHERE user_id = ?` filtering inside every SQL, FTS5, and vector query.
3. **Version Superseding**: *"I often upload a newer version of a document. I can't have answers coming from the old one."*
   - Uploading a newer version (`v2`) atomically marks `v1` as `superseded`, sets old chunks `is_active = 0`, and deletes `v1` from `chunks_fts` inside a single SQLite transaction. Retrieval only reads `is_active = 1`.
4. **Table-Aware PDF & Office Parsing**: *"My files are long PDFs full of tables, not neat text."*
   - Coordinate-based PDF layout reconstruction using `pdfjs-dist` clusters text items into visual rows and aligned column grids, converting tables into GitHub-Flavored Markdown tables (`| Col | ... |`). Large tables split strictly on row boundaries with table headers repeated in every chunk.
5. **Document Discovery for Unfamiliar Files**: *"Half my documents were written by other people. I don't always know what's in them."*
   - Every upload generates an **Auto-Brief** (executive summary, topic tags, page/table counts, and 3 clickable starter questions) plus an inspectable **Extracted Chunks & Tables** explorer.
6. **Hard Cascading Deletion**: *"When I delete something, I expect it to be gone."*
   - Deleting a document atomically purges `documents`, `document_versions`, `chunks` (and embeddings), `chunks_fts`, `message_citations` (so zero derived excerpts survive in chat history), and raw files on disk.

---

## Quick Start (One Command)

### Prerequisites
- **Node.js >= 22.13.0** (uses built-in `node:sqlite` with FTS5 — no Docker or external database required).

### 1. Configure Environment
```bash
cp .env.example .env
```
Set at least one LLM provider key in `.env` (or configure a temporary session key in the UI via **Configure LLM Key**):
- **Gemini**: `GEMINI_API_KEY=...`
- **OpenAI / OpenAI-compatible**: `OPENAI_API_KEY=...` (plus optional `OPENAI_BASE_URL`)
- **Local Ollama**: `OLLAMA_BASE_URL=http://localhost:11434`

> **Note**: Keep `.env` untracked. `.gitignore` excludes `.env`, databases, and uploaded documents.

### 2. Install & Start Everything With One Command
```bash
npm install
npm run dev
```
This launches:
- **Express API**: `http://localhost:4000`
- **Next.js Frontend**: `http://localhost:3000`

### Production Build & Run
```bash
npm run build
npm start
```

### Run Automated Tests & Typecheck
```bash
npm run typecheck
npm test
```

---

## How It Works

```text
[Upload PDF/DOCX/CSV/MD/TXT]
        │
        ▼
[Coordinate & Layout Parser]  ──▶ Reconstructs PDF X/Y columns into Markdown tables + detects headings
        │
        ▼
[Structure-Aware Chunker]     ──▶ Never splits table rows; repeats table headers on oversized tables
        │
        ▼
[Atomic SQLite Transaction]   ──▶ Supersedes prior version (is_active=0 + deletes old FTS5 rows),
        │                         stores embeddings + FTS5 + Auto-Brief
        ▼
[Hybrid Search (RRF)]         ──▶ Tenant-scoped FTS5 BM25 + Cosine Similarity + Pre-LLM Abstention Gate
        │
        ▼
[Grounded JSON Synthesis]     ──▶ Validates citation IDs, forces abstention if ungrounded,
                                  links [1] pills to Evidence Inspector
```

### Key Modules
- `packages/shared/src/index.ts`: Shared Zod schemas and TypeScript DTOs (`DocumentDTO`, `CitationDTO`, `ChatMessageDTO`).
- `apps/api/src/db/schema.ts`: SQLite WAL schema (`users`, `documents`, `document_versions`, `chunks`, `chunks_fts`, `conversations`, `messages`, `message_citations`).
- `apps/api/src/ingest/pdfParser.ts`: Coordinate-aware `pdfjs-dist` parser reconstructing multi-column PDF tables and headings.
- `apps/api/src/ingest/parsers.ts`: HTML-table-preserving DOCX (`mammoth`), RFC-4180 CSV/TSV, Markdown, and TXT parsers.
- `apps/api/src/ingest/chunker.ts`: Structure-preserving chunker keeping Markdown tables intact and repeating headers across split table chunks.
- `apps/api/src/rag/hybridSearch.ts`: Tenant-isolated SQLite FTS5 + dense cosine similarity combined via Reciprocal Rank Fusion (RRF) with table-intent boosting and pre-LLM abstention gating.
- `apps/api/src/llm/provider.ts`: Provider abstraction (Gemini, OpenAI-compatible, Ollama) with local hashed-n-gram embedding fallback and strict JSON citation verification.
- `apps/api/src/services/documentService.ts`: Atomic version superseding, auto-briefing, and hard cascading deletion.
- `apps/web/src/components/`: `AuthGate`, `Workspace`, `MarkdownWithCitations`, `EvidenceInspector`, `ProviderModal`.

---

## Decisions & Trade-offs

| Decision | Choice Made | Alternative Considered | Trade-off & Rationale |
| --- | --- | --- | --- |
| **Storage & Vector Index** | Unified SQLite (`node:sqlite` + FTS5 + JSON float vectors) | Postgres + `pgvector` or separate Qdrant/Pinecone | Zero-config single-command startup (`npm run dev`) AND **ACID atomicity** for version superseding & hard deletion. Trade-off: exact cosine scan in Node scales comfortably to ~50k chunks per user, after which an HNSW/pgvector backend should replace `retrieveActiveEvidence`. |
| **PDF Table Extraction** | Custom coordinate-clustering parser on `pdfjs-dist` | `pdf-parse` raw text or Python `pdfplumber`/Docling | Keeps the stack 100% TypeScript with no Python runtime dependency, while reconstructing aligned multi-column tables into Markdown. Trade-off: scanned image-only PDFs without embedded text require an OCR step first. |
| **Retrieval Strategy** | Hybrid FTS5 BM25 + Vector Cosine via RRF | Pure vector similarity | Pure embeddings often miss exact SKU codes, clause numbers, or dollar figures inside contract tables; BM25 + dense vectors recovers both semantic and exact lexical matches. |
| **Auth Storage** | `httpOnly` cookie + Bearer JWT (`scrypt` + `jose`) | Third-party Auth0/Clerk | Self-contained local evaluation with zero external SaaS setup, while remaining safe against XSS token theft. |

---

## What We Chose Not to Build (and Why)

1. **OCR for Scanned Image PDFs**: Adding Tesseract/native binaries complicates one-command cross-platform setup. Instead, empty-extraction PDFs return a clear, actionable message telling the user to OCR scanned PDFs first.
2. **Real-Time Token Streaming (SSE) for Chat**: Because we run post-generation citation validation (`usedCitationIndices` verification and forced abstention if a model hallucinates or omits citations), buffering the structured JSON response before display prevents showing unverified text that later gets retracted.
3. **Cross-User Document Sharing / Workspaces**: Early user feedback prioritized strict privacy over collaboration. Every table and filesystem path is hard-scoped to a single `user_id` to minimize blast radius.
4. **Background Queue Workers (BullMQ/Redis)**: Synchronous ingestion with an explicit loading indicator keeps deployment to one process and avoids eventual-consistency delays where a user asks a question right after uploading `v2`.

---

## Biggest Risks in This Product

1. **Scanned or Complex Merged-Cell PDFs**: Heuristic X/Y column clustering handles standard financial/SLA tables well, but nested merged cells or rotated/scanned pages can still misalign columns. *Mitigation*: Users can visually inspect extracted Markdown tables in the **Brief & Tables** drawer immediately after upload; adding a vision-LLM page fallback for complex PDFs is the next production upgrade.
2. **Embedding Dimension Mismatch on Provider Switch**: If a user indexes documents with local 256-dim fallback vectors and later adds an OpenAI/Gemini key (1536/768 dims), vector scores cannot be compared directly. *Mitigation*: Each chunk stores `embedding_dim`, and retrieval skips mismatched vectors (falling back to FTS5 BM25 + matching dim) rather than crashing; a production build should trigger a background re-embed job on provider change.
3. **LLM Prompt Injection Inside Third-Party Documents**: Since users upload files written by other people, malicious text inside a PDF could attempt instruction overrides. *Mitigation*: Evidence is explicitly delimited as untrusted data in the prompt, and post-generation checks ensure no out-of-range citations or cross-tenant IDs can ever be returned.
4. **In-Memory Vector Scan Latency at Scale**: Scanning all active chunks of a single tenant in SQLite + JS is sub-10ms for hundreds of pages, but would slow down at >50,000 chunks per user without ANN indexing (`sqlite-vec` or `pgvector`).

---

## AI Setup & One Place the AI Was Wrong

### AI Tooling Setup
- **Instructions File**: See [`CLAUDE.md`](CLAUDE.md) for the six product invariants, TypeScript rules, and verification checklist enforced across every module.
- **Core Workflow Prompts**:
  1. Architecture & invariant mapping from the six user quotes into DB schema, FTS5 isolation, version state transitions, and hard-delete cascade.
  2. Coordinate-based PDF table parser design (`pdfjs-dist` row Y-clustering + column X-anchoring -> Markdown tables).
  3. Integration & API test generation covering real synthetic binary PDFs, cross-tenant isolation, version superseding, and cascading delete.

### One Place the AI Was Wrong (and How We Caught It)
1. **ESM Import-Hoisting & Side-Effectful Server Entrypoint**: Initially, the AI placed `createApp()` and `if (process.env.NODE_ENV !== 'test') app.listen(port)` inside the same `apps/api/src/index.ts` file, and had `httpApi.test.ts` set `process.env.NODE_ENV = 'test'` inside `beforeEach()`.
   - **How we caught it**: Running `npm test` hung indefinitely after printing `[tracedocs-api] listening on http://localhost:4000`. In ES modules, static `import` statements execute *before* `beforeEach()`, so `index.ts` bound port `4000` on import and kept the Node event loop open forever.
   - **How we fixed it**: Extracted pure `createApp()` into `apps/api/src/app.ts` with zero side effects, kept `index.ts` strictly as the runtime entrypoint, and additionally updated `apps/api/src/config.ts` to resolve `.env` and `DATA_DIR` from `import.meta.url` (`REPO_ROOT`) after a live smoke test caught an `EPERM: mkdir 'D:\data\uploads'` failure when launching the built API from the repo root instead of `apps/api/`.

---

## Demo Walkthrough

See [`DEMO_SCRIPT.md`](DEMO_SCRIPT.md) for the step-by-step demo flow using the sample documents in [`samples/`](samples/) and the talking points for **"the one decision I'd defend hardest."**
