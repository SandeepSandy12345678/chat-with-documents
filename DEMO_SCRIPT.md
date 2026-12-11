# TraceDocs — Demo Video Script & Talking Points (2.5–3 Minutes)

This guide walks through the exact demo sequence requested by ViralLens:
1. A concise live product walkthrough proving all 6 early-user pain points are solved.
2. **The one decision you'd defend hardest** (with clear architectural reasoning).

---

## Part 1: Live Product Demo (~2 minutes)

### 0:00 – 0:20 | Intro & One-Command Boot
- Show the terminal running `npm run dev` (starts Express API on `:4000` and Next.js frontend on `:3000` in one command).
- Mention stack: 100% TypeScript (`Next.js + Tailwind` frontend, `Express + node:sqlite + FTS5` backend, shared Zod types).

### 0:20 – 0:50 | Private Account Signup & Table-Aware Upload
- Sign up as **Alice** (`alice@company.com`).
- Upload a table-heavy PDF (or `samples/cloud-vendor-sla-v1.md` / `samples/vendor-contract-tables.pdf`).
- Point out the **Auto-Brief** that opens immediately on the right:
  - *Pain point solved*: "Half my documents were written by other people — I don't know what's in them."
  - Show detected page count, table count, executive summary, topic tags, and clickable **Suggested Questions**, plus the **Extracted Chunks & Tables** tab rendering the PDF table cleanly in Markdown.

### 0:50 – 1:25 | Grounded Answers, Citations & Strict Abstention
- Ask a table question: *"What is the Enterprise monthly fee, uptime SLA, and P1 response time?"*
- Point out inline citations `[1]` and click `[1]` to open the **Source Evidence Inspector** showing document title, `v1 · active`, page number, section heading, and verbatim table excerpt.
- Ask an **unanswerable** question: *"What is Northstar Cloud's SOC 2 auditor name and office street address?"*
- Point out the **Abstained — Insufficient Evidence** banner: TraceDocs refuses to hallucinate from parametric memory.

### 1:25 – 1:55 | Document Versioning (No Stale Answers)
- Click **New Ver** on the document card and upload `samples/cloud-vendor-sla-v2.md` (where notice period changed from **30 days** to **60 days** and Enterprise P1 response changed from **30 minutes** to **15 minutes**).
- Show the version history badge (`v2 active`, `v1 superseded`).
- Re-ask *"What is the termination notice period and Enterprise P1 response time?"*
- Show the answer cites **v2** (`60 days`, `15 minutes`) and NEVER leaks v1 (`30 days`).

### 1:55 – 2:15 | Privacy Isolation & Hard Delete
- Click the **Trash** icon on the document -> **Delete Permanently**.
- Ask the same question again -> TraceDocs abstains because all chunks, FTS entries, vector rows, disk files, and citation snapshots were hard-deleted.
- Briefly note (or show in a second incognito tab) signing up as **Bob** shows an empty vault with zero access to Alice's documents.

---

## Part 2: The One Decision You'd Defend Hardest (~45 seconds)

**Decision**: *Relational + FTS5 + Vector Storage Unified in One Transactional SQLite Engine with Mandatory `user_id` + `is_active` Predicates Inside Every Query (Instead of a Separate Vector DB).*

**Why I'd defend this hardest:**
1. **Atomic consistency for versioning & hard delete**: Early users explicitly warned *"I can't have answers coming from the old version"* and *"When I delete something, I expect it to be gone."* With a separate vector store (Pinecone/Qdrant) + separate SQL database, deleting or superseding a document introduces distributed dual-write failure modes—a crash or lag between SQL and the vector index leaves orphaned vectors or stale v1 chunks leaking into answers. Putting `documents`, `document_versions`, `chunks` (with embeddings), `chunks_fts` (FTS5), and `message_citations` in **one ACID SQLite transaction** guarantees that superseding `v1 -> v2` or hard-deleting a file is **atomic and instantaneous**.
2. **Defense-in-depth multi-tenant isolation**: Every vector scan and every FTS5 `MATCH` query filters by `WHERE user_id = ? AND is_active = 1` inside the data layer itself—never post-filtering top-K results in application memory.
3. **Zero-friction reproducibility & hybrid precision**: Evaluators can run the entire stack with a single `npm run dev` (no Docker/Qdrant/Postgres setup), while SQLite FTS5 BM25 + cosine similarity via Reciprocal Rank Fusion dramatically outperforms pure vector search on exact contract clauses, dollar amounts, and table cells.
4. **Clear upgrade path**: When corpus size per tenant scales past ~100k chunks, the repository/retrieval interface (`retrieveActiveEvidence`) is cleanly isolated behind a single function and can swap to PostgreSQL + `pgvector` with Row-Level Security (RLS) while keeping the exact same ACID transaction guarantee.
