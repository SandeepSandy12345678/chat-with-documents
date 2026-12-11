import mammoth from 'mammoth';
import type { ExtractedBlock, ParsedDocument } from './types.js';
import { parsePdfBuffer } from './pdfParser.js';

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function htmlTableToMarkdown(tableHtml: string): string | null {
  const rowMatches = [...tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  const rows: string[][] = [];

  for (const rowMatch of rowMatches) {
    const cellMatches = [...rowMatch[1].matchAll(/<(th|td)[^>]*>([\s\S]*?)<\/\1>/gi)];
    const cells = cellMatches.map((c) => decodeHtmlEntities(c[2]).replace(/\|/g, '\\|'));
    if (cells.some((c) => c.length > 0)) {
      rows.push(cells);
    }
  }

  if (rows.length === 0) return null;
  const colCount = Math.max(...rows.map((r) => r.length));
  if (colCount === 0) return null;

  const padRow = (r: string[]) => {
    const padded = [...r];
    while (padded.length < colCount) padded.push('');
    return `| ${padded.join(' | ')} |`;
  };

  const header = padRow(rows[0]);
  const sep = `| ${Array(colCount).fill('---').join(' | ')} |`;
  const body = rows.slice(1).map(padRow);
  return [header, sep, ...body].join('\n');
}

function parseDocxHtml(html: string): ParsedDocument {
  const blocks: ExtractedBlock[] = [];
  let tableCount = 0;
  let currentHeading: string | null = null;

  // Tokenize top-level headings, tables, paragraphs, and list items in document order
  const tokenRegex = /<(h[1-6]|table|p|li)[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(html)) !== null) {
    const tag = match[1].toLowerCase();
    const inner = match[2];

    if (tag === 'table') {
      const md = htmlTableToMarkdown(match[0]);
      if (md) {
        tableCount += 1;
        blocks.push({
          type: 'table',
          content: md,
          pageStart: 1,
          pageEnd: 1,
          sectionHeading: currentHeading,
        });
      }
      continue;
    }

    const text = decodeHtmlEntities(inner);
    if (!text) continue;

    if (tag.startsWith('h')) {
      currentHeading = text;
      blocks.push({
        type: 'heading',
        content: text,
        pageStart: 1,
        pageEnd: 1,
        sectionHeading: currentHeading,
      });
    } else {
      blocks.push({
        type: 'paragraph',
        content: tag === 'li' ? `• ${text}` : text,
        pageStart: 1,
        pageEnd: 1,
        sectionHeading: currentHeading,
      });
    }
  }

  return {
    pageCount: 1,
    tableCount,
    blocks,
    plainPreview: blocks
      .slice(0, 12)
      .map((b) => b.content)
      .join('\n\n')
      .slice(0, 3500),
  };
}

function parseDelimitedText(text: string, delimiter: ',' | '\t'): ParsedDocument {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"' && normalized[i + 1] === '"') {
        currentCell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentCell.trim().replace(/\|/g, '\\|'));
      currentCell = '';
    } else if (ch === '\n') {
      currentRow.push(currentCell.trim().replace(/\|/g, '\\|'));
      if (currentRow.some((c) => c.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim().replace(/\|/g, '\\|'));
    if (currentRow.some((c) => c.length > 0)) {
      rows.push(currentRow);
    }
  }

  if (rows.length === 0) {
    return { pageCount: 1, tableCount: 0, blocks: [], plainPreview: '' };
  }

  const colCount = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]) => {
    const copy = [...r];
    while (copy.length < colCount) copy.push('');
    return `| ${copy.join(' | ')} |`;
  };

  const md = [
    pad(rows[0]),
    `| ${Array(colCount).fill('---').join(' | ')} |`,
    ...rows.slice(1).map(pad),
  ].join('\n');

  return {
    pageCount: 1,
    tableCount: 1,
    blocks: [
      {
        type: 'table',
        content: md,
        pageStart: 1,
        pageEnd: 1,
        sectionHeading: 'Tabular Data',
      },
    ],
    plainPreview: md.slice(0, 3500),
  };
}

function parseMarkdownOrText(text: string): ParsedDocument {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ExtractedBlock[] = [];
  let currentHeading: string | null = null;
  let tableCount = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trimEnd();

    if (/^#{1,6}\s+/.test(line)) {
      const heading = line.replace(/^#{1,6}\s+/, '').trim();
      currentHeading = heading;
      blocks.push({
        type: 'heading',
        content: heading,
        pageStart: 1,
        pageEnd: 1,
        sectionHeading: currentHeading,
      });
      i += 1;
      continue;
    }

    // Markdown table detection
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
      const tableLines: string[] = [line];
      i += 1;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim().length > 0) {
        tableLines.push(lines[i].trimEnd());
        i += 1;
      }
      tableCount += 1;
      blocks.push({
        type: 'table',
        content: tableLines.join('\n'),
        pageStart: 1,
        pageEnd: 1,
        sectionHeading: currentHeading,
      });
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim().length > 0 &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }

    blocks.push({
      type: 'paragraph',
      content: paraLines.join(' '),
      pageStart: 1,
      pageEnd: 1,
      sectionHeading: currentHeading,
    });
  }

  return {
    pageCount: 1,
    tableCount,
    blocks,
    plainPreview: blocks
      .slice(0, 12)
      .map((b) => b.content)
      .join('\n\n')
      .slice(0, 3500),
  };
}

export async function parseDocumentBuffer(
  buffer: Buffer,
  filename: string,
  mimeType: string
): Promise<ParsedDocument> {
  const lower = filename.toLowerCase();

  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') {
    return parsePdfBuffer(buffer);
  }

  if (
    lower.endsWith('.docx') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const result = await mammoth.convertToHtml({ buffer });
    return parseDocxHtml(result.value);
  }

  if (lower.endsWith('.csv') || mimeType === 'text/csv') {
    return parseDelimitedText(buffer.toString('utf8'), ',');
  }

  if (lower.endsWith('.tsv') || mimeType === 'text/tab-separated-values') {
    return parseDelimitedText(buffer.toString('utf8'), '\t');
  }

  if (
    lower.endsWith('.md') ||
    lower.endsWith('.markdown') ||
    lower.endsWith('.txt') ||
    mimeType.startsWith('text/')
  ) {
    return parseMarkdownOrText(buffer.toString('utf8'));
  }

  throw new Error(
    `Unsupported file format for "${filename}". Supported formats: PDF, DOCX, CSV, TSV, Markdown (.md), and TXT.`
  );
}
