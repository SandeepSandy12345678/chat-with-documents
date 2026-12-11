import { z } from 'zod';

export const SignupSchema = z.object({
  email: z.string().email().max(255),
  name: z.string().trim().min(1).max(120),
  password: z.string().min(8).max(128),
});

export const LoginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(128),
});

export const ChatRequestSchema = z.object({
  conversationId: z.string().uuid().optional(),
  question: z.string().trim().min(1).max(4000),
  documentIds: z.array(z.string().uuid()).optional(),
});

export type SignupInput = z.infer<typeof SignupSchema>;
export type LoginInput = z.infer<typeof LoginSchema>;
export type ChatRequestInput = z.infer<typeof ChatRequestSchema>;

export interface UserDTO {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

export type VersionStatus = 'processing' | 'active' | 'superseded' | 'failed';
export type ChunkType = 'text' | 'table' | 'heading_context';

export interface DocumentVersionDTO {
  id: string;
  documentId: string;
  versionNumber: number;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  pageCount: number;
  tableCount: number;
  chunkCount: number;
  status: VersionStatus;
  summary: string | null;
  topics: string[];
  suggestedQuestions: string[];
  errorMessage: string | null;
  createdAt: string;
}

export interface DocumentDTO {
  id: string;
  title: string;
  normalizedKey: string;
  activeVersionId: string | null;
  activeVersion: DocumentVersionDTO | null;
  versions: DocumentVersionDTO[];
  createdAt: string;
  updatedAt: string;
}

export interface CitationDTO {
  index: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionId: string;
  versionNumber: number;
  pageStart: number;
  pageEnd: number;
  sectionHeading: string | null;
  chunkType: ChunkType;
  excerpt: string;
  relevanceScore: number;
}

export interface ChatMessageDTO {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  abstained: boolean;
  abstentionReason: string | null;
  citations: CitationDTO[];
  createdAt: string;
}

export interface ConversationDTO {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderStatusDTO {
  activeProvider: 'openai' | 'gemini' | 'ollama' | 'unconfigured';
  embeddingProvider: 'openai' | 'gemini' | 'ollama' | 'local';
  hasServerKey: boolean;
  modelName: string | null;
}
