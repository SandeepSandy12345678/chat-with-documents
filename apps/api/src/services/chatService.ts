import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ChatMessageDTO, CitationDTO, ConversationDTO } from '@tracedocs/shared';
import { retrieveActiveEvidence } from '../rag/hybridSearch.js';
import { generateGroundedAnswer, type ProviderOverride } from '../llm/provider.js';

interface ConversationRow {
  id: string;
  user_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  user_id: string;
  role: 'user' | 'assistant';
  content: string;
  abstained: number;
  abstention_reason: string | null;
  created_at: string;
}

interface CitationRow {
  id: string;
  message_id: string;
  citation_index: number;
  chunk_id: string;
  document_id: string;
  document_title: string;
  version_id: string;
  version_number: number;
  page_start: number;
  page_end: number;
  section_heading: string | null;
  chunk_type: 'text' | 'table' | 'heading_context';
  excerpt: string;
  relevance_score: number;
}

function toConversationDTO(row: ConversationRow): ConversationDTO {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toCitationDTO(row: CitationRow): CitationDTO {
  return {
    index: row.citation_index,
    chunkId: row.chunk_id,
    documentId: row.document_id,
    documentTitle: row.document_title,
    versionId: row.version_id,
    versionNumber: row.version_number,
    pageStart: row.page_start,
    pageEnd: row.page_end,
    sectionHeading: row.section_heading,
    chunkType: row.chunk_type,
    excerpt: row.excerpt,
    relevanceScore: row.relevance_score,
  };
}

export function listUserConversations(db: DatabaseSync, userId: string): ConversationDTO[] {
  const rows = db
    .prepare('SELECT * FROM conversations WHERE user_id = ? ORDER BY updated_at DESC')
    .all(userId) as unknown as ConversationRow[];
  return rows.map(toConversationDTO);
}

export function getConversationMessages(
  db: DatabaseSync,
  userId: string,
  conversationId: string
): { conversation: ConversationDTO; messages: ChatMessageDTO[] } | null {
  const conv = db
    .prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?')
    .get(conversationId, userId) as ConversationRow | undefined;

  if (!conv) return null;

  const messages = db
    .prepare(
      'SELECT * FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC'
    )
    .all(conversationId, userId) as unknown as MessageRow[];

  const citations = db
    .prepare(
      `SELECT mc.* FROM message_citations mc
       JOIN messages m ON m.id = mc.message_id
       WHERE m.conversation_id = ? AND mc.user_id = ?
       ORDER BY mc.citation_index ASC`
    )
    .all(conversationId, userId) as unknown as CitationRow[];

  const citationsByMsg = new Map<string, CitationDTO[]>();
  for (const c of citations) {
    const list = citationsByMsg.get(c.message_id) ?? [];
    list.push(toCitationDTO(c));
    citationsByMsg.set(c.message_id, list);
  }

  return {
    conversation: toConversationDTO(conv),
    messages: messages.map((m) => ({
      id: m.id,
      conversationId: m.conversation_id,
      role: m.role,
      content: m.content,
      abstained: Boolean(m.abstained),
      abstentionReason: m.abstention_reason,
      citations: citationsByMsg.get(m.id) ?? [],
      createdAt: m.created_at,
    })),
  };
}

export function deleteUserConversation(
  db: DatabaseSync,
  userId: string,
  conversationId: string
): boolean {
  const result = db
    .prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?')
    .run(conversationId, userId);
  return result.changes > 0;
}

export async function askGroundedQuestion(
  db: DatabaseSync,
  params: {
    userId: string;
    conversationId?: string;
    question: string;
    documentIds?: string[];
    providerOverride?: ProviderOverride;
  }
): Promise<{ conversation: ConversationDTO; userMessage: ChatMessageDTO; assistantMessage: ChatMessageDTO }> {
  const now = new Date().toISOString();
  let convRow: ConversationRow | undefined;

  if (params.conversationId) {
    convRow = db
      .prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?')
      .get(params.conversationId, params.userId) as ConversationRow | undefined;
    if (!convRow) {
      throw new Error('Conversation not found.');
    }
  } else {
    const convId = crypto.randomUUID();
    const title = params.question.slice(0, 64) + (params.question.length > 64 ? '...' : '');
    db.prepare(
      'INSERT INTO conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(convId, params.userId, title, now, now);
    convRow = {
      id: convId,
      user_id: params.userId,
      title,
      created_at: now,
      updated_at: now,
    };
  }

  // Load recent history before inserting current message
  const priorRows = db
    .prepare(
      'SELECT role, content FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 6'
    )
    .all(convRow.id, params.userId) as Array<{ role: 'user' | 'assistant'; content: string }>;
  const history = [...priorRows].reverse();

  const userMsgId = crypto.randomUUID();
  const userTime = new Date().toISOString();
  db.prepare(
    `INSERT INTO messages (id, conversation_id, user_id, role, content, abstained, abstention_reason, created_at)
     VALUES (?, ?, ?, 'user', ?, 0, NULL, ?)`
  ).run(userMsgId, convRow.id, params.userId, params.question, userTime);

  const { passages, corpusSummaries } = await retrieveActiveEvidence(db, {
    userId: params.userId,
    question: params.question,
    documentIds: params.documentIds,
    providerOverride: params.providerOverride,
  });

  const synthesis = await generateGroundedAnswer(
    params.question,
    passages,
    history,
    corpusSummaries,
    params.providerOverride
  );

  const assistantMsgId = crypto.randomUUID();
  const assistantTime = new Date().toISOString();

  const usedPassages = synthesis.abstained
    ? []
    : passages.filter((p) => synthesis.usedIndices.includes(p.citationIndex));

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `INSERT INTO messages (id, conversation_id, user_id, role, content, abstained, abstention_reason, created_at)
       VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?)`
    ).run(
      assistantMsgId,
      convRow.id,
      params.userId,
      synthesis.answer,
      synthesis.abstained ? 1 : 0,
      synthesis.abstentionReason,
      assistantTime
    );

    const insertCit = db.prepare(
      `INSERT INTO message_citations (
        id, message_id, user_id, citation_index, chunk_id, document_id, document_title,
        version_id, version_number, page_start, page_end, section_heading, chunk_type,
        excerpt, relevance_score
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const p of usedPassages) {
      insertCit.run(
        crypto.randomUUID(),
        assistantMsgId,
        params.userId,
        p.citationIndex,
        p.chunkId,
        p.documentId,
        p.documentTitle,
        p.versionId,
        p.versionNumber,
        p.pageStart,
        p.pageEnd,
        p.sectionHeading,
        p.chunkType,
        p.content,
        p.relevanceScore
      );
    }

    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ? AND user_id = ?').run(
      assistantTime,
      convRow.id,
      params.userId
    );
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return {
    conversation: { ...toConversationDTO(convRow), updatedAt: assistantTime },
    userMessage: {
      id: userMsgId,
      conversationId: convRow.id,
      role: 'user',
      content: params.question,
      abstained: false,
      abstentionReason: null,
      citations: [],
      createdAt: userTime,
    },
    assistantMessage: {
      id: assistantMsgId,
      conversationId: convRow.id,
      role: 'assistant',
      content: synthesis.answer,
      abstained: synthesis.abstained,
      abstentionReason: synthesis.abstentionReason,
      citations: usedPassages.map((p) => ({
        index: p.citationIndex,
        chunkId: p.chunkId,
        documentId: p.documentId,
        documentTitle: p.documentTitle,
        versionId: p.versionId,
        versionNumber: p.versionNumber,
        pageStart: p.pageStart,
        pageEnd: p.pageEnd,
        sectionHeading: p.sectionHeading,
        chunkType: p.chunkType,
        excerpt: p.content,
        relevanceScore: p.relevanceScore,
      })),
      createdAt: assistantTime,
    },
  };
}
