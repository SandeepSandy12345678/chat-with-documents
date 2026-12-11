import type { DocumentChunkInput, ExtractedBlock } from './types.js';

const TARGET_TEXT_CHARS = 1100;
const OVERLAP_CHARS = 160;
const MAX_TABLE_CHUNK_CHARS = 1700;

function splitLargeParagraph(text: string, maxChars: number, overlap: number): string[] {
  if (text.length <= maxChars) return [text];

  const sentences = text.split(/(?<=[.!?])\s+/);
  const parts: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (current.trim()) {
        parts.push(current.trim());
        current = '';
      }
      for (let i = 0; i < sentence.length; i += maxChars - overlap) {
        parts.push(sentence.slice(i, i + maxChars).trim());
      }
      continue;
    }

    if (current.length + sentence.length + 1 > maxChars && current.trim()) {
      parts.push(current.trim());
      const tail = current.slice(Math.max(0, current.length - overlap)).trim();
      current = tail ? `${tail} ${sentence}` : sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }

  if (current.trim()) {
    parts.push(current.trim());
  }
  return parts;
}

function splitLargeTable(markdownTable: string, maxChars: number): string[] {
  const lines = markdownTable
    .split('\n')
    .map((l) => l.trimEnd())
    .filter(Boolean);

  if (lines.length <= 3 || markdownTable.length <= maxChars) {
    return [markdownTable];
  }

  const headerLine = lines[0] ?? '';
  const separatorLine = lines[1]?.includes('---') ? lines[1] : '';
  const hasHeader = Boolean(headerLine && separatorLine);
  const headerPrefix = hasHeader ? `${headerLine}\n${separatorLine}` : '';
  const bodyLines = hasHeader ? lines.slice(2) : lines;

  const chunks: string[] = [];
  let buffer: string[] = headerPrefix ? [headerPrefix] : [];
  let bufferLen = headerPrefix.length;

  for (const row of bodyLines) {
    if (bufferLen + row.length + 1 > maxChars && buffer.length > (hasHeader ? 1 : 0)) {
      chunks.push(buffer.join('\n'));
      buffer = headerPrefix ? [headerPrefix, row] : [row];
      bufferLen = (headerPrefix ? headerPrefix.length + 1 : 0) + row.length;
    } else {
      buffer.push(row);
      bufferLen += row.length + 1;
    }
  }

  if (buffer.length > (hasHeader ? 1 : 0) || chunks.length === 0) {
    chunks.push(buffer.join('\n'));
  }

  return chunks;
}

export function chunkExtractedBlocks(blocks: ExtractedBlock[]): DocumentChunkInput[] {
  const chunks: DocumentChunkInput[] = [];
  let currentHeading: string | null = null;
  let textBuffer = '';
  let textPageStart = 1;
  let textPageEnd = 1;

  const flushTextBuffer = () => {
    const trimmed = textBuffer.trim();
    if (!trimmed) {
      textBuffer = '';
      return;
    }

    const parts = splitLargeParagraph(trimmed, TARGET_TEXT_CHARS, OVERLAP_CHARS);
    for (const part of parts) {
      const prefix = currentHeading ? `[Section: ${currentHeading}]\n` : '';
      chunks.push({
        chunkIndex: chunks.length,
        pageStart: textPageStart,
        pageEnd: textPageEnd,
        sectionHeading: currentHeading,
        chunkType: 'text',
        content: `${prefix}${part}`,
      });
    }
    textBuffer = '';
  };

  for (const block of blocks) {
    if (block.sectionHeading) {
      currentHeading = block.sectionHeading;
    }

    if (block.type === 'heading') {
      flushTextBuffer();
      currentHeading = block.content.trim();
      textPageStart = block.pageStart;
      textPageEnd = block.pageEnd;
      continue;
    }

    if (block.type === 'table') {
      flushTextBuffer();
      const tableParts = splitLargeTable(block.content.trim(), MAX_TABLE_CHUNK_CHARS);
      for (const tablePart of tableParts) {
        const prefix = currentHeading ? `[Section: ${currentHeading}]\n` : '';
        chunks.push({
          chunkIndex: chunks.length,
          pageStart: block.pageStart,
          pageEnd: block.pageEnd,
          sectionHeading: currentHeading,
          chunkType: 'table',
          content: `${prefix}${tablePart}`,
        });
      }
      continue;
    }

    // Paragraph block
    const clean = block.content.trim();
    if (!clean) continue;

    if (!textBuffer) {
      textPageStart = block.pageStart;
      textPageEnd = block.pageEnd;
      textBuffer = clean;
    } else if (textBuffer.length + clean.length + 2 <= TARGET_TEXT_CHARS) {
      textBuffer = `${textBuffer}\n\n${clean}`;
      textPageEnd = Math.max(textPageEnd, block.pageEnd);
    } else {
      flushTextBuffer();
      textPageStart = block.pageStart;
      textPageEnd = block.pageEnd;
      textBuffer = clean;
    }
  }

  flushTextBuffer();

  return chunks;
}
