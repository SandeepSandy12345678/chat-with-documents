import type { ProviderStatusDTO } from '@tracedocs/shared';

export type LlmProviderKind = 'openai' | 'gemini' | 'ollama' | 'unconfigured';

export interface ProviderOverride {
  provider?: 'openai' | 'gemini' | 'ollama';
  apiKey?: string;
  model?: string;
  baseUrl?: string;
}

export interface DocumentBriefResult {
  summary: string;
  topics: string[];
  suggestedQuestions: string[];
}

export interface EvidencePassage {
  citationIndex: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionId: string;
  versionNumber: number;
  pageStart: number;
  pageEnd: number;
  sectionHeading: string | null;
  chunkType: 'text' | 'table' | 'heading_context';
  content: string;
  relevanceScore: number;
}

export interface GroundedSynthesisResult {
  abstained: boolean;
  abstentionReason: string | null;
  answer: string;
  usedIndices: number[];
}

const LOCAL_EMBED_DIM = 256;

export function computeLocalEmbedding(text: string): number[] {
  const vec = new Float32Array(LOCAL_EMBED_DIM);
  const normalized = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  const tokens = normalized.split(/\s+/).filter((t) => t.length >= 2);

  for (const tok of tokens) {
    // Word unigram hash
    let h = 2166136261;
    for (let i = 0; i < tok.length; i += 1) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % LOCAL_EMBED_DIM;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign * 1.5;

    // Character trigram hashes for morphological/typo resilience
    for (let i = 0; i <= tok.length - 3; i += 1) {
      const tri = tok.slice(i, i + 3);
      let th = 2166136261;
      for (let j = 0; j < tri.length; j += 1) {
        th ^= tri.charCodeAt(j);
        th = Math.imul(th, 16777619);
      }
      const tidx = Math.abs(th) % LOCAL_EMBED_DIM;
      const tsign = (th & 1) === 0 ? 1 : -1;
      vec[tidx] += tsign * 0.6;
    }
  }

  let norm = 0;
  for (let i = 0; i < LOCAL_EMBED_DIM; i += 1) {
    norm += vec[i] * vec[i];
  }
  norm = Math.sqrt(norm);
  if (norm === 0) return Array.from(vec);
  return Array.from(vec, (v) => v / norm);
}

export function resolveProviderConfig(override?: ProviderOverride): {
  kind: LlmProviderKind;
  apiKey?: string;
  baseUrl?: string;
  chatModel: string;
  embedModel: string;
  hasServerKey: boolean;
} {
  const envPref = (process.env.LLM_PROVIDER ?? 'auto').toLowerCase();
  const preferred = override?.provider ?? (envPref === 'auto' ? undefined : envPref);

  const geminiKey = override?.provider === 'gemini' ? override.apiKey : process.env.GEMINI_API_KEY?.trim();
  const openaiKey = override?.provider === 'openai' ? override.apiKey : process.env.OPENAI_API_KEY?.trim();
  const ollamaUrl =
    (override?.provider === 'ollama' ? override.baseUrl : undefined) ??
    process.env.OLLAMA_BASE_URL?.trim();

  if (preferred === 'gemini' && geminiKey) {
    return {
      kind: 'gemini',
      apiKey: geminiKey,
      chatModel: override?.model || process.env.GEMINI_CHAT_MODEL || 'gemini-2.5-flash',
      embedModel: process.env.GEMINI_EMBED_MODEL || 'gemini-embedding-001',
      hasServerKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
    };
  }

  if (preferred === 'openai' && openaiKey) {
    return {
      kind: 'openai',
      apiKey: openaiKey,
      baseUrl: (override?.baseUrl || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
      chatModel: override?.model || process.env.OPENAI_CHAT_MODEL || 'gpt-4o-mini',
      embedModel: process.env.OPENAI_EMBED_MODEL || 'text-embedding-3-small',
      hasServerKey: Boolean(process.env.OPENAI_API_KEY?.trim()),
    };
  }

  if (preferred === 'ollama' && ollamaUrl) {
    return {
      kind: 'ollama',
      baseUrl: ollamaUrl.replace(/\/$/, ''),
      chatModel: override?.model || process.env.OLLAMA_CHAT_MODEL || 'llama3.2',
      embedModel: process.env.OLLAMA_EMBED_MODEL || 'nomic-embed-text',
      hasServerKey: Boolean(process.env.OLLAMA_BASE_URL?.trim()),
    };
  }

  // Auto-detection priority
  if (geminiKey) {
    return {
      kind: 'gemini',
      apiKey: geminiKey,
      chatModel: process.env.GEMINI_CHAT_MODEL || 'gemini-2.5-flash',
      embedModel: process.env.GEMINI_EMBED_MODEL || 'gemini-embedding-001',
      hasServerKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
    };
  }
  if (openaiKey) {
    return {
      kind: 'openai',
      apiKey: openaiKey,
      baseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
      chatModel: process.env.OPENAI_CHAT_MODEL || 'gpt-4o-mini',
      embedModel: process.env.OPENAI_EMBED_MODEL || 'text-embedding-3-small',
      hasServerKey: Boolean(process.env.OPENAI_API_KEY?.trim()),
    };
  }
  if (ollamaUrl) {
    return {
      kind: 'ollama',
      baseUrl: ollamaUrl.replace(/\/$/, ''),
      chatModel: process.env.OLLAMA_CHAT_MODEL || 'llama3.2',
      embedModel: process.env.OLLAMA_EMBED_MODEL || 'nomic-embed-text',
      hasServerKey: Boolean(process.env.OLLAMA_BASE_URL?.trim()),
    };
  }

  return {
    kind: 'unconfigured',
    chatModel: '',
    embedModel: '',
    hasServerKey: false,
  };
}

export function getProviderStatus(override?: ProviderOverride): ProviderStatusDTO {
  const resolved = resolveProviderConfig(override);
  return {
    activeProvider: resolved.kind,
    embeddingProvider: resolved.kind === 'unconfigured' ? 'local' : resolved.kind,
    hasServerKey: resolved.hasServerKey,
    modelName: resolved.chatModel || null,
  };
}

export async function embedTexts(
  texts: string[],
  override?: ProviderOverride
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const cfg = resolveProviderConfig(override);

  try {
    if (cfg.kind === 'openai' && cfg.apiKey) {
      const res = await fetch(`${cfg.baseUrl}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.embedModel,
          input: texts.map((t) => t.slice(0, 8000)),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { data?: Array<{ embedding: number[] }> };
        if (data.data && data.data.length === texts.length) {
          return data.data.map((d) => d.embedding);
        }
      }
    }

    if (cfg.kind === 'gemini' && cfg.apiKey) {
      const requests = texts.map((t) => ({
        model: `models/${cfg.embedModel}`,
        content: { parts: [{ text: t.slice(0, 8000) }] },
      }));
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${cfg.embedModel}:batchEmbedContents?key=${encodeURIComponent(cfg.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ requests }),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as { embeddings?: Array<{ values: number[] }> };
        if (data.embeddings && data.embeddings.length === texts.length) {
          return data.embeddings.map((e) => e.values);
        }
      }
    }

    if (cfg.kind === 'ollama' && cfg.baseUrl) {
      const vectors: number[][] = [];
      for (const text of texts) {
        const res = await fetch(`${cfg.baseUrl}/api/embeddings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: cfg.embedModel, prompt: text.slice(0, 8000) }),
        });
        if (!res.ok) throw new Error('Ollama embedding failed');
        const data = (await res.json()) as { embedding: number[] };
        vectors.push(data.embedding);
      }
      return vectors;
    }
  } catch (err) {
    console.warn('[embeddings] falling back to local hybrid vector:', (err as Error).message);
  }

  return texts.map((t) => computeLocalEmbedding(t));
}

async function callChatCompletion(
  systemPrompt: string,
  userPrompt: string,
  override?: ProviderOverride
): Promise<string> {
  const cfg = resolveProviderConfig(override);
  if (cfg.kind === 'unconfigured') {
    throw new Error(
      'No LLM provider configured. Set GEMINI_API_KEY, OPENAI_API_KEY, or OLLAMA_BASE_URL in .env, or enter a session API key in Provider Settings.'
    );
  }

  if (cfg.kind === 'openai' && cfg.apiKey) {
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.chatModel,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      const msg = await res.text();
      throw new Error(`OpenAI chat error (${res.status}): ${msg.slice(0, 300)}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content ?? '';
  }

  if (cfg.kind === 'gemini' && cfg.apiKey) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${cfg.chatModel}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
      }
    );
    if (!res.ok) {
      const msg = await res.text();
      throw new Error(`Gemini chat error (${res.status}): ${msg.slice(0, 300)}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  }

  if (cfg.kind === 'ollama' && cfg.baseUrl) {
    const res = await fetch(`${cfg.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: cfg.chatModel,
        stream: false,
        format: 'json',
        options: { temperature: 0.1 },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      const msg = await res.text();
      throw new Error(`Ollama chat error (${res.status}): ${msg.slice(0, 300)}`);
    }
    const data = (await res.json()) as { message?: { content?: string } };
    return data.message?.content ?? '';
  }

  throw new Error('Unsupported LLM provider configuration.');
}

function parseJsonSafe<T>(raw: string): T | null {
  try {
    const cleaned = raw
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = raw.indexOf('{');
    const lastBrace = raw.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(raw.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function buildExtractiveFallbackBrief(
  title: string,
  plainPreview: string,
  headings: string[],
  pageCount: number,
  tableCount: number
): DocumentBriefResult {
  const snippet = plainPreview
    .split(/\n+/)
    .filter((l) => !l.startsWith('| ---') && l.trim().length > 20)
    .slice(0, 3)
    .join(' ')
    .slice(0, 320);

  const topics = headings.slice(0, 5).map((h) => h.slice(0, 48));
  if (topics.length === 0) topics.push('Uploaded Document');

  const questions: string[] = [
    `What are the main points covered in "${title}"?`,
    tableCount > 0
      ? `Summarize the key figures or rows from the tables in "${title}".`
      : `What obligations, deadlines, or rules are mentioned in "${title}"?`,
    headings[0]
      ? `What does the "${headings[0].slice(0, 50)}" section specify?`
      : `Are there any conditions, exceptions, or totals in "${title}"?`,
  ];

  return {
    summary:
      snippet ||
      `Indexed ${pageCount} page(s) and ${tableCount} table(s) from "${title}". Ask a question below to inspect grounded passages.`,
    topics,
    suggestedQuestions: questions,
  };
}

export async function generateDocumentBrief(
  title: string,
  plainPreview: string,
  headings: string[],
  pageCount: number,
  tableCount: number,
  override?: ProviderOverride
): Promise<DocumentBriefResult> {
  const cfg = resolveProviderConfig(override);
  if (cfg.kind === 'unconfigured') {
    return buildExtractiveFallbackBrief(title, plainPreview, headings, pageCount, tableCount);
  }

  try {
    const systemPrompt = `You summarize newly uploaded user documents so the reader immediately understands what an unfamiliar file contains.
Return STRICT JSON with keys:
- "summary": 2-4 crisp factual sentences describing what the document is, who/what it covers, and key contents (only from the excerpt).
- "topics": array of 3-5 short topic tags (2-4 words each).
- "suggestedQuestions": array of 3 specific, useful starter questions the user could ask this document.`;

    const userPrompt = `Document Title: ${title}
Pages: ${pageCount}, Tables detected: ${tableCount}
Headings: ${headings.slice(0, 12).join(' | ') || 'None detected'}

Document Excerpt:
${plainPreview.slice(0, 5500)}`;

    const raw = await callChatCompletion(systemPrompt, userPrompt, override);
    const parsed = parseJsonSafe<Partial<DocumentBriefResult>>(raw);
    if (
      parsed &&
      typeof parsed.summary === 'string' &&
      Array.isArray(parsed.topics) &&
      Array.isArray(parsed.suggestedQuestions)
    ) {
      return {
        summary: parsed.summary.trim(),
        topics: parsed.topics.map(String).slice(0, 6),
        suggestedQuestions: parsed.suggestedQuestions.map(String).slice(0, 3),
      };
    }
  } catch (err) {
    console.warn('[brief] falling back to extractive brief:', (err as Error).message);
  }

  return buildExtractiveFallbackBrief(title, plainPreview, headings, pageCount, tableCount);
}

export async function generateGroundedAnswer(
  question: string,
  passages: EvidencePassage[],
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>,
  corpusSummaries: Array<{ title: string; versionNumber: number; summary: string }>,
  override?: ProviderOverride
): Promise<GroundedSynthesisResult> {
  if (passages.length === 0) {
    return {
      abstained: true,
      abstentionReason: 'No matching passages were found in your active documents.',
      answer:
        "I couldn't find any relevant information in your active documents to answer this question. Try rephrasing, selecting specific documents, or uploading a file that covers this topic.",
      usedIndices: [],
    };
  }

  const systemPrompt = `You are TraceDocs, a high-precision document intelligence assistant.
Users make real decisions based on your answers. A WRONG OR UNVERIFIED ANSWER IS WORSE THAN NO ANSWER.

STRICT RULES:
1. Answer ONLY using the provided Evidence Passages. NEVER use outside knowledge, assumptions, or unstated facts.
2. Every factual statement MUST be backed by inline bracket citations like [1] or [2] matching the Evidence Passages below.
3. If the Evidence Passages do NOT contain enough information to answer the question reliably—or if the requested metric/clause/name is absent—you MUST abstain by setting "grounded": false.
4. When reading Markdown tables in evidence, read columns and rows carefully and preserve exact numbers, dates, currencies, and units. Use a Markdown table in your answer when comparing tabular rows.
5. Never reference superseded or deleted documents; only use the active evidence given.

Return STRICT JSON with exactly these keys:
{
  "grounded": boolean,
  "abstentionReason": string | null,
  "answer": string,
  "usedCitationIndices": number[]
}`;

  const evidenceText = passages
    .map(
      (p) =>
        `[${p.citationIndex}] Document: "${p.documentTitle}" (v${p.versionNumber}, Page ${
          p.pageStart === p.pageEnd ? p.pageStart : `${p.pageStart}-${p.pageEnd}`
        }, Type: ${p.chunkType}${p.sectionHeading ? `, Section: ${p.sectionHeading}` : ''})\n${p.content}`
    )
    .join('\n\n---\n\n');

  const historyText = conversationHistory
    .slice(-6)
    .map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 600)}`)
    .join('\n');

  const corpusText =
    corpusSummaries.length > 0
      ? `Active Document Overviews:\n${corpusSummaries
          .slice(0, 10)
          .map((d) => `- "${d.title}" (v${d.versionNumber}): ${d.summary}`)
          .join('\n')}\n\n`
      : '';

  const userPrompt = `${corpusText}${
    historyText ? `Recent Conversation:\n${historyText}\n\n` : ''
  }User Question: ${question}

Evidence Passages:
${evidenceText}`;

  const raw = await callChatCompletion(systemPrompt, userPrompt, override);
  const parsed = parseJsonSafe<{
    grounded?: boolean;
    abstentionReason?: string | null;
    answer?: string;
    usedCitationIndices?: number[];
  }>(raw);

  if (!parsed || typeof parsed.answer !== 'string') {
    throw new Error('Model returned an invalid structured response.');
  }

  const maxIdx = passages.length;
  const bracketRefs = [...parsed.answer.matchAll(/\[(\d+)\]/g)]
    .map((m) => Number(m[1]))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= maxIdx);

  const declaredRefs = Array.isArray(parsed.usedCitationIndices)
    ? parsed.usedCitationIndices.filter((n) => Number.isInteger(n) && n >= 1 && n <= maxIdx)
    : [];

  const validIndices = Array.from(new Set([...bracketRefs, ...declaredRefs])).sort((a, b) => a - b);

  // Strip any hallucinated out-of-range bracket indices from answer text
  const sanitizedAnswer = parsed.answer.replace(/\[(\d+)\]/g, (full, numStr: string) => {
    const num = Number(numStr);
    return num >= 1 && num <= maxIdx ? full : '';
  });

  if (parsed.grounded === false || validIndices.length === 0) {
    return {
      abstained: true,
      abstentionReason:
        parsed.abstentionReason ||
        'Retrieved passages did not contain sufficient verified evidence to answer this question.',
      answer:
        parsed.grounded === false && sanitizedAnswer.trim()
          ? sanitizedAnswer.trim()
          : 'I cannot answer this reliably from your uploaded documents because the active passages do not contain enough supporting evidence.',
      usedIndices: [],
    };
  }

  return {
    abstained: false,
    abstentionReason: null,
    answer: sanitizedAnswer.trim(),
    usedIndices: validIndices,
  };
}
