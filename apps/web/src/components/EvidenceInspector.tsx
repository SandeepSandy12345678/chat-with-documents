'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  X,
  FileText,
  Table2,
  GitBranch,
  Sparkles,
  CheckCircle2,
  Archive,
  MessageSquarePlus,
} from 'lucide-react';
import type { CitationDTO } from '@tracedocs/shared';
import type { DocumentPreviewResponse } from '@/lib/api';

interface EvidenceInspectorProps {
  selectedCitation: CitationDTO | null;
  documentPreview: DocumentPreviewResponse | null;
  loadingPreview: boolean;
  onClose: () => void;
  onAskSuggested: (question: string, documentId: string) => void;
}

export function EvidenceInspector({
  selectedCitation,
  documentPreview,
  loadingPreview,
  onClose,
  onAskSuggested,
}: EvidenceInspectorProps) {
  if (!selectedCitation && !documentPreview && !loadingPreview) return null;

  return (
    <aside className="flex h-full w-full flex-col border-l border-slate-800/90 bg-slate-950/95 lg:w-[410px] xl:w-[450px]">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          {selectedCitation ? (
            <>
              <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-xs font-semibold text-sky-300">
                [{selectedCitation.index}]
              </span>
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                Source Evidence
              </span>
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4 text-sky-400" />
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                Document Explorer
              </span>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {selectedCitation && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">
                  {selectedCitation.documentTitle}
                </h3>
                <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                  v{selectedCitation.versionNumber} · active
                </span>
              </div>

              <div className="mt-2.5 flex flex-wrap gap-2 text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                  <FileText className="h-3 w-3" />
                  Page{' '}
                  {selectedCitation.pageStart === selectedCitation.pageEnd
                    ? selectedCitation.pageStart
                    : `${selectedCitation.pageStart}-${selectedCitation.pageEnd}`}
                </span>
                <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                  {selectedCitation.chunkType === 'table' ? (
                    <>
                      <Table2 className="h-3 w-3 text-sky-400" />
                      Extracted Table
                    </>
                  ) : (
                    'Text Passage'
                  )}
                </span>
                <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                  Relevance {(selectedCitation.relevanceScore * 100).toFixed(0)}%
                </span>
              </div>

              {selectedCitation.sectionHeading && (
                <div className="mt-2.5 text-xs text-slate-400">
                  Section:{' '}
                  <span className="font-medium text-slate-200">
                    {selectedCitation.sectionHeading}
                  </span>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-sky-500/30 bg-slate-900/50 p-4">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-sky-400">
                Verbatim Retrieved Excerpt
              </div>
              <div className="prose-docs">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {selectedCitation.excerpt}
                </ReactMarkdown>
              </div>
            </div>
          </div>
        )}

        {!selectedCitation && loadingPreview && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-center text-xs text-slate-400">
            Loading document brief and parsed chunks...
          </div>
        )}

        {!selectedCitation && documentPreview && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <h3 className="text-sm font-semibold text-white">
                {documentPreview.document.title}
              </h3>
              {documentPreview.document.activeVersion && (
                <>
                  <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-slate-300">
                    <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                      v{documentPreview.document.activeVersion.versionNumber} · active
                    </span>
                    <span className="rounded bg-slate-800 px-2 py-0.5">
                      {documentPreview.document.activeVersion.pageCount} page(s)
                    </span>
                    <span className="rounded bg-slate-800 px-2 py-0.5">
                      {documentPreview.document.activeVersion.tableCount} table(s)
                    </span>
                    <span className="rounded bg-slate-800 px-2 py-0.5">
                      {documentPreview.document.activeVersion.chunkCount} chunks
                    </span>
                  </div>

                  {documentPreview.document.activeVersion.summary && (
                    <div className="mt-3">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Auto-Brief (What’s Inside)
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-200">
                        {documentPreview.document.activeVersion.summary}
                      </p>
                    </div>
                  )}

                  {documentPreview.document.activeVersion.topics.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {documentPreview.document.activeVersion.topics.map((topic) => (
                        <span
                          key={topic}
                          className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 text-[11px] text-slate-300"
                        >
                          {topic}
                        </span>
                      ))}
                    </div>
                  )}

                  {documentPreview.document.activeVersion.suggestedQuestions.length > 0 && (
                    <div className="mt-4 space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Suggested Questions
                      </div>
                      {documentPreview.document.activeVersion.suggestedQuestions.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => onAskSuggested(q, documentPreview.document.id)}
                          className="flex w-full items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 text-left text-xs text-slate-200 transition hover:border-sky-500/40 hover:bg-slate-900"
                        >
                          <MessageSquarePlus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                          <span>{q}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <GitBranch className="h-3.5 w-3.5" />
                Version History
              </div>
              <div className="mt-2.5 space-y-2">
                {documentPreview.document.versions.map((ver) => (
                  <div
                    key={ver.id}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                  >
                    <div>
                      <div className="font-medium text-slate-200">
                        v{ver.versionNumber} — {ver.originalFilename}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {new Date(ver.createdAt).toLocaleString()} · {ver.chunkCount} chunks
                      </div>
                    </div>
                    {ver.status === 'active' ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        Active
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2 py-0.5 text-[11px] text-slate-400">
                        <Archive className="h-3 w-3" />
                        Superseded
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Extracted Chunks & Tables ({documentPreview.chunks.length})
              </div>
              {documentPreview.chunks.map((chunk) => (
                <div
                  key={chunk.id}
                  className="rounded-xl border border-slate-800 bg-slate-900/40 p-3"
                >
                  <div className="mb-2 flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      Chunk #{chunk.chunkIndex + 1} · Page {chunk.pageStart}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 ${
                        chunk.chunkType === 'table'
                          ? 'bg-sky-500/15 text-sky-300'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {chunk.chunkType}
                    </span>
                  </div>
                  <div className="prose-docs">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{chunk.content}</ReactMarkdown>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
