import type { ChunkType } from '@tracedocs/shared';

export interface ExtractedBlock {
  type: 'heading' | 'paragraph' | 'table';
  content: string;
  pageStart: number;
  pageEnd: number;
  sectionHeading: string | null;
}

export interface ParsedDocument {
  pageCount: number;
  tableCount: number;
  blocks: ExtractedBlock[];
  plainPreview: string;
}

export interface DocumentChunkInput {
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  sectionHeading: string | null;
  chunkType: ChunkType;
  content: string;
}
