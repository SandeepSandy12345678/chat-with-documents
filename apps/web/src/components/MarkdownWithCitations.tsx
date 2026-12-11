'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { CitationDTO } from '@tracedocs/shared';

interface MarkdownWithCitationsProps {
  content: string;
  citations?: CitationDTO[];
  activeCitationChunkId?: string | null;
  onSelectCitation?: (citation: CitationDTO) => void;
}

export function MarkdownWithCitations({
  content,
  citations = [],
  activeCitationChunkId,
  onSelectCitation,
}: MarkdownWithCitationsProps) {
  // Turn standalone [1], [2] markers into safe CommonMark anchors so they render as interactive pills
  const processed =
    citations.length > 0
      ? content.replace(/\[(\d+)\](?!\()/g, '[cite:$1](#cite-$1)')
      : content;

  const citationMap = new Map<number, CitationDTO>();
  for (const c of citations) {
    citationMap.set(c.index, c);
  }

  return (
    <div className="prose-docs">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a({ href, children }) {
            if (href?.startsWith('#cite-')) {
              const num = Number(href.replace('#cite-', ''));
              const matched = citationMap.get(num);
              if (matched && onSelectCitation) {
                const isSelected = activeCitationChunkId === matched.chunkId;
                return (
                  <button
                    type="button"
                    onClick={() => onSelectCitation(matched)}
                    title={`${matched.documentTitle} (v${matched.versionNumber}, p.${matched.pageStart})`}
                    className={`mx-0.5 inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold transition ${
                      isSelected
                        ? 'bg-sky-400 text-slate-950 ring-2 ring-sky-300/60'
                        : 'bg-sky-500/20 text-sky-300 hover:bg-sky-500/35'
                    }`}
                  >
                    [{num}]
                  </button>
                );
              }
              return (
                <span className="mx-0.5 inline-flex items-center rounded bg-slate-800 px-1 py-0.5 font-mono text-[11px] text-slate-300">
                  [{num}]
                </span>
              );
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="text-sky-400 underline hover:text-sky-300"
              >
                {children}
              </a>
            );
          },
        }}
      >
        {processed}
      </ReactMarkdown>
    </div>
  );
}
