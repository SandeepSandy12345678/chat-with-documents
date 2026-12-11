import type {
  ChatMessageDTO,
  ConversationDTO,
  DocumentDTO,
  ProviderStatusDTO,
  UserDTO,
} from '@tracedocs/shared';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export interface ByokConfig {
  provider: 'openai' | 'gemini' | 'ollama';
  apiKey: string;
  model: string;
  baseUrl: string;
}

export interface DocumentPreviewResponse {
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
}

function buildHeaders(byok?: ByokConfig | null, isJson = true): HeadersInit {
  const headers: Record<string, string> = {};
  if (isJson) {
    headers['Content-Type'] = 'application/json';
  }
  if (byok && (byok.apiKey.trim() || byok.baseUrl.trim())) {
    headers['x-llm-provider'] = byok.provider;
    if (byok.apiKey.trim()) headers['x-llm-api-key'] = byok.apiKey.trim();
    if (byok.model.trim()) headers['x-llm-model'] = byok.model.trim();
    if (byok.baseUrl.trim()) headers['x-llm-base-url'] = byok.baseUrl.trim();
  }
  return headers;
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    credentials: 'include',
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  signup(body: { email: string; name: string; password: string }) {
    return apiFetch<{ user: UserDTO; token: string }>('/api/auth/signup', {
      method: 'POST',
      headers: buildHeaders(null, true),
      body: JSON.stringify(body),
    });
  },
  login(body: { email: string; password: string }) {
    return apiFetch<{ user: UserDTO; token: string }>('/api/auth/login', {
      method: 'POST',
      headers: buildHeaders(null, true),
      body: JSON.stringify(body),
    });
  },
  logout() {
    return apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },
  me() {
    return apiFetch<{ user: UserDTO }>('/api/auth/me');
  },

  listDocuments() {
    return apiFetch<{ documents: DocumentDTO[] }>('/api/documents');
  },
  getDocumentPreview(documentId: string) {
    return apiFetch<DocumentPreviewResponse>(`/api/documents/${documentId}/preview`);
  },
  uploadDocument(
    params: { file: File; title?: string; replaceDocumentId?: string },
    byok?: ByokConfig | null
  ) {
    const form = new FormData();
    form.append('file', params.file);
    if (params.title) form.append('title', params.title);
    if (params.replaceDocumentId) form.append('replaceDocumentId', params.replaceDocumentId);

    return apiFetch<{ document: DocumentDTO; supersededVersionNumber: number | null }>(
      '/api/documents/upload',
      {
        method: 'POST',
        headers: buildHeaders(byok, false),
        body: form,
      }
    );
  },
  deleteDocument(documentId: string) {
    return apiFetch<{ ok: boolean; deletedDocumentId: string }>(
      `/api/documents/${documentId}`,
      { method: 'DELETE' }
    );
  },

  getProviderStatus(byok?: ByokConfig | null) {
    return apiFetch<ProviderStatusDTO>('/api/chat/provider', {
      headers: buildHeaders(byok, false),
    });
  },
  listConversations() {
    return apiFetch<{ conversations: ConversationDTO[] }>('/api/chat/conversations');
  },
  getConversationMessages(conversationId: string) {
    return apiFetch<{ conversation: ConversationDTO; messages: ChatMessageDTO[] }>(
      `/api/chat/conversations/${conversationId}/messages`
    );
  },
  deleteConversation(conversationId: string) {
    return apiFetch<{ ok: boolean }>(`/api/chat/conversations/${conversationId}`, {
      method: 'DELETE',
    });
  },
  askQuestion(
    body: { conversationId?: string; question: string; documentIds?: string[] },
    byok?: ByokConfig | null
  ) {
    return apiFetch<{
      conversation: ConversationDTO;
      userMessage: ChatMessageDTO;
      assistantMessage: ChatMessageDTO;
    }>('/api/chat/ask', {
      method: 'POST',
      headers: buildHeaders(byok, true),
      body: JSON.stringify(body),
    });
  },
};
