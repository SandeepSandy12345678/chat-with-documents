import type { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';
import {
  computeLocalEmbedding,
  embedTexts,
  type EvidencePassage,
  type ProviderOverride,
} from '../llm/provider.js';

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'as',
  'and', 'or', 'but', 'if', 'then', 'than', 'that', 'this', 'these', 'those',
  'what', 'which', 'who', 'whom', 'whose', 'when', 'where', 'why', 'how',
  'do', 'does', 'did', 'can', 'could', 'would', 'should', 'will', 'shall',
  'my', 'your', 'our', 'their', 'me', 'i', 'we', 'you', 'it', 'its',
  'about', 'into', 'over', 'after', 'before', 'between', 'all', 'any',
]);

function extractSearchTerms(query: string): string[] {
  const tokens = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return Array.from(new Set(tokens)).slice(0, 16);
}

function buildFtsQuery(terms: string[]): string | null {
  if (terms.length === 0) return null;
  // Prefix matching for short/stemmed terms combined with OR for high recall
  return terms.map((t) => `"${t}"*`).join(' OR ');
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function isDiscoveryQuestion(question: string): boolean {
  return /\b(what('s| is) in|summarize|summary|overview|topics|what documents|all (my )?(files|docs|documents)|uploaded)\b/i.test(
    question
  );
}

interface ActiveChunkRow {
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
  embedding_json: string;
  embedding_dim: number;
}

interface FtsMatchRow {
  chunk_id: string;
  rank: number;
}

export async function retrieveActiveEvidence(
  db: DatabaseSync,
  params: {
    userId: string;
    question: string;
    documentIds?: string[];
    topK?: number;
    providerOverride?: ProviderOverride;
  }
): Promise<{
  passages: EvidencePassage[];
  corpusSummaries: Array<{ title: string; versionNumber: number; summary: string }>;
}> {
  const topK = params.topK ?? config.ragTopK;
  const docFilterIds = params.documentIds?.filter(Boolean) ?? [];

  // Load corpus summaries strictly scoped to this user's active versions
  const summarySql =
    docFilterIds.length > 0
      ? `SELECT d.title, v.version_number, COALESCE(v.summary, '') AS summary
         FROM documents d
         JOIN document_versions v ON v.id = d.active_version_id
         WHERE d.user_id = ? AND v.user_id = ? AND v.status = 'active'
           AND d.id IN (${docFilterIds.map(() => '?').join(',')})
         ORDER BY d.updated_at DESC`
      : `SELECT d.title, v.version_number, COALESCE(v.summary, '') AS summary
         FROM documents d
         JOIN document_versions v ON v.id = d.active_version_id
         WHERE d.user_id = ? AND v.user_id = ? AND v.status = 'active'
         ORDER BY d.updated_at DESC`;

  const corpusSummaries = db
    .prepare(summarySql)
    .all(params.userId, params.userId, ...docFilterIds) as Array<{
    title: string;
    version_number: number;
    summary: string;
  }>;

  // Load active chunks strictly filtered by user_id and is_active = 1
  const chunkSql =
    docFilterIds.length > 0
      ? `SELECT c.id AS chunk_id, c.document_id, d.title AS document_title,
                c.version_id, v.version_number, c.page_start, c.page_end,
                c.section_heading, c.chunk_type, c.content, c.embedding_json, c.embedding_dim
         FROM chunks c
         JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id
         JOIN document_versions v ON v.id = c.version_id AND v.user_id = c.user_id
         WHERE c.user_id = ? AND c.is_active = 1 AND v.status = 'active'
           AND c.document_id IN (${docFilterIds.map(() => '?').join(',')})`
      : `SELECT c.id AS chunk_id, c.document_id, d.title AS document_title,
                c.version_id, v.version_number, c.page_start, c.page_end,
                c.section_heading, c.chunk_type, c.content, c.embedding_json, c.embedding_dim
         FROM chunks c
         JOIN documents d ON d.id = c.document_id AND d.user_id = c.user_id
         JOIN document_versions v ON v.id = c.version_id AND v.user_id = c.user_id
         WHERE c.user_id = ? AND c.is_active = 1 AND v.status = 'active'`;

  const activeChunks = db
    .prepare(chunkSql)
    .all(params.userId, ...docFilterIds) as unknown as ActiveChunkRow[];

  if (activeChunks.length === 0) {
    return {
      passages: [],
      corpusSummaries: corpusSummaries.map((s) => ({
        title: s.title,
        versionNumber: s.version_number,
        summary: s.summary,
      })),
    };
  }

  // 1. Lexical FTS5 retrieval (tenant-isolated in SQL)
  const terms = extractSearchTerms(params.question);
  const ftsQuery = buildFtsQuery(terms);
  const ftsRankMap = new Map<string, number>();

  if (ftsQuery) {
    try {
      const ftsSql =
        docFilterIds.length > 0
          ? `SELECT chunk_id, bm25(chunks_fts, 1.5, 1.2, 1.0) AS rank
             FROM chunks_fts
             WHERE chunks_fts MATCH ? AND user_id = ?
               AND document_id IN (${docFilterIds.map(() => '?').join(',')})
             ORDER BY rank ASC
             LIMIT 30`
          : `SELECT chunk_id, bm25(chunks_fts, 1.5, 1.2, 1.0) AS rank
             FROM chunks_fts
             WHERE chunks_fts MATCH ? AND user_id = ?
             ORDER BY rank ASC
             LIMIT 30`;

      const ftsRows = db
        .prepare(ftsSql)
        .all(ftsQuery, params.userId, ...docFilterIds) as unknown as FtsMatchRow[];
      ftsRows.forEach((r, idx) => ftsRankMap.set(r.chunk_id, idx + 1));
    } catch {
      // Malformed FTS5 query safely ignored; vector + term fallback still executes
    }
  }

  // 2. Dense vector similarity
  const [primaryQueryVec] = await embedTexts([params.question], params.providerOverride);
  const localQueryVec = computeLocalEmbedding(params.question);

  const vectorScored = activeChunks.map((row) => {
    let sim = 0;
    try {
      const vec = JSON.parse(row.embedding_json) as number[];
      if (vec.length === primaryQueryVec.length) {
        sim = cosineSimilarity(primaryQueryVec, vec);
      } else if (vec.length === localQueryVec.length) {
        sim = cosineSimilarity(localQueryVec, vec);
      }
    } catch {
      sim = 0;
    }

    const lower = `${row.document_title} ${row.section_heading ?? ''} ${row.content}`.toLowerCase();
    const matchedTerms = terms.filter((t) => lower.includes(t)).length;
    const lexicalOverlap = terms.length > 0 ? matchedTerms / terms.length : 0;

    return { row, sim, lexicalOverlap };
  });

  vectorScored.sort((a, b) => b.sim - a.sim);
  const vectorRankMap = new Map<string, number>();
  vectorScored.forEach((item, idx) => vectorRankMap.set(item.row.chunk_id, idx + 1));

  // 3. Reciprocal Rank Fusion + calibrated confidence score
  const fused = vectorScored.map((item) => {
    const vRank = vectorRankMap.get(item.row.chunk_id) ?? 999;
    const fRank = ftsRankMap.get(item.row.chunk_id);
    const rrf = 1 / (60 + vRank) + (fRank !== undefined ? 1.25 / (60 + fRank) : 0);
    // Boost table chunks slightly when question mentions numbers, totals, fees, rates, or tables
    const tableHint =
      item.row.chunk_type === 'table' &&
      /\b(table|total|fee|cost|price|rate|amount|schedule|tier|column|row|percent|%|budget|salary|limit)\b/i.test(
        params.question
      )
        ? 0.012
        : 0;

    const combinedScore = rrf + item.sim * 0.25 + item.lexicalOverlap * 0.2 + tableHint;
    return {
      ...item,
      hasFtsHit: fRank !== undefined,
      combinedScore,
    };
  });

  fused.sort((a, b) => b.combinedScore - a.combinedScore);

  const discovery = isDiscoveryQuestion(params.question);
  const topCandidate = fused[0];

  // Strict pre-LLM abstention gate if query has zero lexical hits AND low vector similarity
  if (
    !discovery &&
    topCandidate &&
    !topCandidate.hasFtsHit &&
    topCandidate.lexicalOverlap === 0 &&
    topCandidate.sim < config.ragMinSimilarity
  ) {
    return {
      passages: [],
      corpusSummaries: corpusSummaries.map((s) => ({
        title: s.title,
        versionNumber: s.version_number,
        summary: s.summary,
      })),
    };
  }

  // Filter weak tail passages while always keeping top results for discovery questions
  const selected = (
    discovery
      ? fused.slice(0, topK)
      : fused.filter(
          (item, idx) =>
            idx < 3 ||
            item.hasFtsHit ||
            item.lexicalOverlap > 0.15 ||
            item.sim >= config.ragMinSimilarity
        )
  ).slice(0, topK);

  const passages: EvidencePassage[] = selected.map((item, idx) => ({
    citationIndex: idx + 1,
    chunkId: item.row.chunk_id,
    documentId: item.row.document_id,
    documentTitle: item.row.document_title,
    versionId: item.row.version_id,
    versionNumber: item.row.version_number,
    pageStart: item.row.page_start,
    pageEnd: item.row.page_end,
    sectionHeading: item.row.section_heading,
    chunkType: item.row.chunk_type,
    content: item.row.content,
    relevanceScore: Number(Math.min(0.99, Math.max(0.05, item.combinedScore * 2.1)).toFixed(3)),
  }));

  return {
    passages,
    corpusSummaries: corpusSummaries.map((s) => ({
      title: s.title,
      versionNumber: s.version_number,
      summary: s.summary,
    })),
  };
}
