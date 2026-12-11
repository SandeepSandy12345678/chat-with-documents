import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import type { ExtractedBlock, ParsedDocument } from './types.js';

const require = createRequire(import.meta.url);

interface PositionedItem {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CellSpan {
  x: number;
  endX: number;
  text: string;
}

interface VisualRow {
  y: number;
  height: number;
  cells: CellSpan[];
  fullText: string;
}

function median(values: number[]): number {
  if (values.length === 0) return 10;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function clusterRows(items: PositionedItem[], bodyHeight: number): VisualRow[] {
  if (items.length === 0) return [];
  const yTolerance = Math.max(3, bodyHeight * 0.45);
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);

  const rowGroups: PositionedItem[][] = [];
  for (const item of sorted) {
    const lastGroup = rowGroups[rowGroups.length - 1];
    if (lastGroup && Math.abs(lastGroup[0].y - item.y) <= yTolerance) {
      lastGroup.push(item);
    } else {
      rowGroups.push([item]);
    }
  }

  const colGapThreshold = Math.max(12, bodyHeight * 1.15);

  return rowGroups
    .map((group) => {
      group.sort((a, b) => a.x - b.x);
      const cells: CellSpan[] = [];
      for (const item of group) {
        const clean = item.text.replace(/\s+/g, ' ').trim();
        if (!clean) continue;

        const prev = cells[cells.length - 1];
        const gap = prev ? item.x - prev.endX : Infinity;

        if (prev && gap <= colGapThreshold) {
          const joiner = gap > 1.2 ? ' ' : '';
          prev.text = `${prev.text}${joiner}${clean}`;
          prev.endX = Math.max(prev.endX, item.x + item.width);
        } else {
          cells.push({
            x: item.x,
            endX: item.x + Math.max(item.width, clean.length * 4),
            text: clean,
          });
        }
      }

      const rowHeight = median(group.map((g) => g.height).filter((h) => h > 0));
      return {
        y: group[0].y,
        height: rowHeight,
        cells,
        fullText: cells.map((c) => c.text).join(' ').trim(),
      };
    })
    .filter((r) => r.cells.length > 0 && r.fullText.length > 0);
}

function discoverColumnAnchors(rows: VisualRow[]): number[] {
  const xPoints = rows.flatMap((r) => r.cells.map((c) => c.x)).sort((a, b) => a - b);
  if (xPoints.length === 0) return [];

  const clusters: number[][] = [];
  for (const x of xPoints) {
    const last = clusters[clusters.length - 1];
    if (last && x - last[last.length - 1] <= 26) {
      last.push(x);
    } else {
      clusters.push([x]);
    }
  }

  // Keep column anchors supported by at least 2 rows (or >= 40% of rows)
  const minSupport = Math.max(2, Math.floor(rows.length * 0.4));
  return clusters
    .filter((c) => c.length >= minSupport)
    .map((c) => c.reduce((acc, v) => acc + v, 0) / c.length);
}

function formatTableRows(rows: VisualRow[], anchors: number[]): string | null {
  if (anchors.length < 2 || rows.length < 2) return null;

  const grid: string[][] = rows.map((row) => {
    const line = Array(anchors.length).fill('') as string[];
    for (const cell of row.cells) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < anchors.length; i += 1) {
        const dist = Math.abs(cell.x - anchors[i]);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      const safe = cell.text.replace(/\|/g, '\\|');
      line[bestIdx] = line[bestIdx] ? `${line[bestIdx]} ${safe}` : safe;
    }
    return line;
  });

  // Drop completely empty columns
  const nonEmptyCols = anchors
    .map((_, colIdx) => colIdx)
    .filter((colIdx) => grid.some((r) => r[colIdx].length > 0));

  if (nonEmptyCols.length < 2) return null;

  const trimmedGrid = grid.map((r) => nonEmptyCols.map((c) => r[c]));
  const header = `| ${trimmedGrid[0].join(' | ')} |`;
  const sep = `| ${nonEmptyCols.map(() => '---').join(' | ')} |`;
  const body = trimmedGrid.slice(1).map((r) => `| ${r.join(' | ')} |`);
  return [header, sep, ...body].join('\n');
}

function isLikelyHeading(row: VisualRow, bodyHeight: number): boolean {
  if (row.cells.length > 2) return false;
  const text = row.fullText;
  if (text.length < 3 || text.length > 120) return false;
  if (row.height >= bodyHeight * 1.18) return true;
  if (/^(\d+(\.\d+)*|Section\s+\d+|Article\s+[IVX\d]+)[:.\s]+[A-Z]/i.test(text) && text.length < 85) {
    return true;
  }
  return false;
}

export async function parsePdfBuffer(buffer: Buffer): Promise<ParsedDocument> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const workerPath = require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;

  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    verbosity: 0,
    useSystemFonts: true,
    isEvalSupported: false,
  });

  const pdfDoc = await loadingTask.promise;
  const pageCount = pdfDoc.numPages;

  // Pass 1: extract positioned text items per page and estimate median body font height
  const pagesItems: PositionedItem[][] = [];
  const allHeights: number[] = [];

  for (let p = 1; p <= pageCount; p += 1) {
    const page = await pdfDoc.getPage(p);
    const content = await page.getTextContent();
    const items: PositionedItem[] = [];

    for (const raw of content.items) {
      if (!('str' in raw) || typeof raw.str !== 'string') continue;
      if (!raw.str.trim()) continue;
      const transform = raw.transform as number[];
      const x = transform[4] ?? 0;
      const y = transform[5] ?? 0;
      const height = Math.abs(raw.height || transform[3] || 10);
      const width = Math.abs(raw.width || raw.str.length * (height * 0.5));
      items.push({ text: raw.str, x, y, width, height });
      if (height > 4 && height < 48) {
        allHeights.push(height);
      }
    }
    pagesItems.push(items);
  }

  const bodyHeight = median(allHeights);
  const blocks: ExtractedBlock[] = [];
  let currentHeading: string | null = null;
  let tableCount = 0;

  // Pass 2: per-page row clustering, table region detection, and paragraph grouping
  for (let pageIdx = 0; pageIdx < pagesItems.length; pageIdx += 1) {
    const pageNum = pageIdx + 1;
    const rows = clusterRows(pagesItems[pageIdx], bodyHeight);
    let i = 0;
    let paragraphLines: string[] = [];

    const flushParagraph = () => {
      if (paragraphLines.length === 0) return;
      blocks.push({
        type: 'paragraph',
        content: paragraphLines.join(' ').replace(/\s+/g, ' ').trim(),
        pageStart: pageNum,
        pageEnd: pageNum,
        sectionHeading: currentHeading,
      });
      paragraphLines = [];
    };

    while (i < rows.length) {
      const row = rows[i];

      // Check for multi-column table span starting at row i
      if (row.cells.length >= 2) {
        let j = i + 1;
        while (j < rows.length && rows[j].cells.length >= 2) {
          j += 1;
        }
        const span = rows.slice(i, j);
        if (span.length >= 2) {
          const anchors = discoverColumnAnchors(span);
          const mdTable = formatTableRows(span, anchors);
          if (mdTable) {
            flushParagraph();
            tableCount += 1;
            blocks.push({
              type: 'table',
              content: mdTable,
              pageStart: pageNum,
              pageEnd: pageNum,
              sectionHeading: currentHeading,
            });
            i = j;
            continue;
          }
        }
      }

      if (isLikelyHeading(row, bodyHeight)) {
        flushParagraph();
        currentHeading = row.fullText;
        blocks.push({
          type: 'heading',
          content: currentHeading,
          pageStart: pageNum,
          pageEnd: pageNum,
          sectionHeading: currentHeading,
        });
        i += 1;
        continue;
      }

      paragraphLines.push(row.fullText);
      // Break paragraph on clear vertical gap (> 1.8x line height)
      const nextRow = rows[i + 1];
      if (nextRow && row.y - nextRow.y > bodyHeight * 1.9) {
        flushParagraph();
      }
      i += 1;
    }

    flushParagraph();
  }

  return {
    pageCount,
    tableCount,
    blocks,
    plainPreview: blocks
      .slice(0, 15)
      .map((b) => b.content)
      .join('\n\n')
      .slice(0, 3500),
  };
}
