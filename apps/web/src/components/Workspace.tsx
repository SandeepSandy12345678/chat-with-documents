'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ShieldCheck,
  Upload,
  Trash2,
  GitBranch,
  Eye,
  Send,
  Plus,
  LogOut,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  FileText,
  Table2,
  Loader2,
  MessageSquare,
  Sparkles,
} from 'lucide-react';
import type {
  ChatMessageDTO,
  CitationDTO,
  ConversationDTO,
  DocumentDTO,
  ProviderStatusDTO,
  UserDTO,
} from '@tracedocs/shared';
import { api, type ByokConfig, type DocumentPreviewResponse } from '@/lib/api';
import { MarkdownWithCitations } from './MarkdownWithCitations';
import { EvidenceInspector } from './EvidenceInspector';
import { ProviderModal } from './ProviderModal';

interface WorkspaceProps {
  user: UserDTO;
  onSignedOut: () => void;
}

export function Workspace({ user, onSignedOut }: WorkspaceProps) {
  const [documents, setDocuments] = useState<DocumentDTO[]>([]);
  const [conversations, setConversations] = useState<ConversationDTO[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [sidebarTab, setSidebarTab] = useState<'docs' | 'chats'>('docs');

  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [selectedCitation, setSelectedCitation] = useState<CitationDTO | null>(null);
  const [documentPreview, setDocumentPreview] = useState<DocumentPreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [providerStatus, setProviderStatus] = useState<ProviderStatusDTO | null>(null);
  const [byok, setByok] = useState<ByokConfig | null>(null);
  const [providerModalOpen, setProviderModalOpen] = useState(false);

  const [confirmDeleteDoc, setConfirmDeleteDoc] = useState<DocumentDTO | null>(null);
  const [versionTargetDocId, setVersionTargetDocId] = useState<string | undefined>(undefined);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const versionInputRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const refreshAll = useCallback(async (currentByok: ByokConfig | null) => {
    const [docsRes, convsRes, provRes] = await Promise.all([
      api.listDocuments(),
      api.listConversations(),
      api.getProviderStatus(currentByok),
    ]);
    setDocuments(docsRes.documents);
    setConversations(convsRes.conversations);
    setProviderStatus(provRes);
  }, []);

  useEffect(() => {
    refreshAll(byok).catch((err) => {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load workspace');
    });
  }, [byok, refreshAll]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, asking]);

  async function handleFileUpload(file: File, replaceDocumentId?: string) {
    setErrorBanner(null);
    setUploadNotice(null);
    setUploading(true);
    try {
      const res = await api.uploadDocument({ file, replaceDocumentId }, byok);
      await refreshAll(byok);
      if (res.supersededVersionNumber) {
        setUploadNotice(
          `Uploaded "${res.document.title}" v${res.document.activeVersion?.versionNumber}. Previous v${res.supersededVersionNumber} is now superseded and excluded from search.`
        );
      } else {
        setUploadNotice(
          `Indexed "${res.document.title}" (${res.document.activeVersion?.pageCount ?? 1} page(s), ${res.document.activeVersion?.tableCount ?? 0} table(s)).`
        );
      }
      // Open brief automatically for unfamiliar/newly uploaded files
      setSelectedCitation(null);
      setLoadingPreview(true);
      const preview = await api.getDocumentPreview(res.document.id);
      setDocumentPreview(preview);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      setLoadingPreview(false);
      setVersionTargetDocId(undefined);
    }
  }

  async function handleInspectDocument(docId: string) {
    setSelectedCitation(null);
    setDocumentPreview(null);
    setLoadingPreview(true);
    try {
      const preview = await api.getDocumentPreview(docId);
      setDocumentPreview(preview);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not load document preview');
    } finally {
      setLoadingPreview(false);
    }
  }

  async function handleConfirmDelete() {
    if (!confirmDeleteDoc) return;
    const target = confirmDeleteDoc;
    setConfirmDeleteDoc(null);
    setErrorBanner(null);
    try {
      await api.deleteDocument(target.id);
      setSelectedDocIds((prev) => prev.filter((id) => id !== target.id));
      if (documentPreview?.document.id === target.id) setDocumentPreview(null);
      if (selectedCitation?.documentId === target.id) setSelectedCitation(null);
      if (activeConvId) {
        const refreshed = await api.getConversationMessages(activeConvId);
        setMessages(refreshed.messages);
      }
      await refreshAll(byok);
      setUploadNotice(
        `Permanently deleted "${target.title}" and purged all chunks, indexes, disk files, and citation snapshots.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  async function handleSelectConversation(convId: string) {
    setErrorBanner(null);
    try {
      const data = await api.getConversationMessages(convId);
      setActiveConvId(data.conversation.id);
      setMessages(data.messages);
      setSelectedCitation(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load conversation');
    }
  }

  async function handleAsk(customPrompt?: string, scopedDocId?: string) {
    const q = (customPrompt ?? question).trim();
    if (!q || asking) return;

    setErrorBanner(null);
    if (!customPrompt) setQuestion('');

    const optimisticUser: ChatMessageDTO = {
      id: `temp-${Date.now()}`,
      conversationId: activeConvId ?? 'pending',
      role: 'user',
      content: q,
      abstained: false,
      abstentionReason: null,
      citations: [],
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);
    setAsking(true);

    try {
      const docIds = scopedDocId
        ? [scopedDocId]
        : selectedDocIds.length > 0
        ? selectedDocIds
        : undefined;

      const res = await api.askQuestion(
        { conversationId: activeConvId, question: q, documentIds: docIds },
        byok
      );
      setActiveConvId(res.conversation.id);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUser.id),
        res.userMessage,
        res.assistantMessage,
      ]);
      if (res.assistantMessage.citations.length > 0) {
        setDocumentPreview(null);
        setSelectedCitation(res.assistantMessage.citations[0]);
      }
      const convs = await api.listConversations();
      setConversations(convs.conversations);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
      setErrorBanner(err instanceof Error ? err.message : 'Failed to generate answer');
    } finally {
      setAsking(false);
    }
  }

  function toggleDocFilter(docId: string) {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  }

  async function handleLogout() {
    await api.logout();
    onSignedOut();
  }

  const allSuggested = documents
    .flatMap((d) =>
      (d.activeVersion?.suggestedQuestions ?? []).slice(0, 1).map((q) => ({
        docId: d.id,
        title: d.title,
        question: q,
      }))
    )
    .slice(0, 4);

  return (
    <div className="flex h-screen flex-col bg-[#090b10] text-slate-200">
      {/* Top Bar */}
      <header className="flex items-center justify-between border-b border-slate-800/90 bg-slate-950/90 px-4 py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-white">TraceDocs</span>
              <span className="hidden rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 sm:inline-flex">
                Isolated Vault · {user.name}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setProviderModalOpen(true)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${
              providerStatus?.activeProvider === 'unconfigured'
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">
              {providerStatus?.activeProvider === 'unconfigured'
                ? 'Configure LLM Key'
                : `${providerStatus?.activeProvider.toUpperCase()} · ${providerStatus?.modelName}`}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveConvId(undefined);
              setMessages([]);
              setSelectedCitation(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
            New Chat
          </button>

          <button
            type="button"
            onClick={handleLogout}
            title="Sign out"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-400 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Main 3-Pane Body */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Sidebar: Documents & Chats */}
        <aside className="flex w-80 shrink-0 flex-col border-r border-slate-800/90 bg-slate-950/60">
          <div className="flex border-b border-slate-800 p-2 gap-1">
            <button
              type="button"
              onClick={() => setSidebarTab('docs')}
              className={`flex-1 rounded-md py-1.5 text-xs font-medium transition ${
                sidebarTab === 'docs'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Documents ({documents.length})
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab('chats')}
              className={`flex-1 rounded-md py-1.5 text-xs font-medium transition ${
                sidebarTab === 'chats'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              History ({conversations.length})
            </button>
          </div>

          {sidebarTab === 'docs' ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="p-3 border-b border-slate-800/70">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.docx,.csv,.tsv,.md,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleFileUpload(file);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={versionInputRef}
                  type="file"
                  accept=".pdf,.docx,.csv,.tsv,.md,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file && versionTargetDocId) {
                      handleFileUpload(file, versionTargetDocId);
                    }
                    e.target.value = '';
                  }}
                />

                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-sky-500/40 bg-sky-500/10 px-3 py-2.5 text-xs font-medium text-sky-300 transition hover:bg-sky-500/15 disabled:opacity-60"
                >
                  {uploading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Parsing tables & indexing...
                    </>
                  ) : (
                    <>
                      <Upload className="h-4 w-4" />
                      Upload PDF, DOCX, CSV, MD, TXT
                    </>
                  )}
                </button>

                {selectedDocIds.length > 0 && (
                  <div className="mt-2 flex items-center justify-between rounded-lg bg-sky-500/10 px-2.5 py-1 text-[11px] text-sky-300">
                    <span>Scoped to {selectedDocIds.length} doc(s)</span>
                    <button
                      type="button"
                      onClick={() => setSelectedDocIds([])}
                      className="underline hover:text-white"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                {documents.length === 0 ? (
                  <div className="rounded-xl border border-slate-800/80 bg-slate-900/40 p-4 text-center text-xs text-slate-400">
                    Your private vault is empty. Upload a contract, policy, report, or table-heavy
                    PDF to begin.
                  </div>
                ) : (
                  documents.map((doc) => {
                    const ver = doc.activeVersion;
                    const isChecked = selectedDocIds.includes(doc.id);
                    const olderCount = Math.max(0, doc.versions.length - 1);

                    return (
                      <div
                        key={doc.id}
                        className={`rounded-xl border p-3 transition ${
                          isChecked
                            ? 'border-sky-500/50 bg-sky-500/5'
                            : 'border-slate-800/90 bg-slate-900/50 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleDocFilter(doc.id)}
                            title="Restrict chat to this document"
                            className="mt-1 rounded border-slate-700 bg-slate-950 text-sky-500"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <h3 className="truncate text-xs font-semibold text-white">
                                {doc.title}
                              </h3>
                              {ver && (
                                <span className="shrink-0 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                                  v{ver.versionNumber}
                                </span>
                              )}
                            </div>

                            {ver && (
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                                <span className="inline-flex items-center gap-1">
                                  <FileText className="h-3 w-3" />
                                  {ver.pageCount}p
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Table2 className="h-3 w-3" />
                                  {ver.tableCount} tbl
                                </span>
                                {olderCount > 0 && (
                                  <span className="text-amber-300/90">
                                    {olderCount} superseded
                                  </span>
                                )}
                              </div>
                            )}

                            {ver?.summary && (
                              <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                                {ver.summary}
                              </p>
                            )}

                            <div className="mt-2.5 flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleInspectDocument(doc.id)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 hover:border-sky-500/50 hover:text-sky-300"
                              >
                                <Eye className="h-3 w-3" />
                                Brief & Tables
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setVersionTargetDocId(doc.id);
                                  versionInputRef.current?.click();
                                }}
                                title="Upload a newer version (supersedes old version)"
                                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-300 hover:border-amber-500/50 hover:text-amber-300"
                              >
                                <GitBranch className="h-3 w-3" />
                                New Ver
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteDoc(doc)}
                                title="Permanently delete document"
                                className="ml-auto rounded-md p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {conversations.length === 0 ? (
                <div className="rounded-xl border border-slate-800/80 bg-slate-900/40 p-4 text-center text-xs text-slate-400">
                  No conversations yet. Ask a question to start.
                </div>
              ) : (
                conversations.map((conv) => (
                  <div
                    key={conv.id}
                    className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 text-xs transition ${
                      activeConvId === conv.id
                        ? 'border-sky-500/50 bg-sky-500/10 text-white'
                        : 'border-slate-800 bg-slate-900/40 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectConversation(conv.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <MessageSquare className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span className="truncate">{conv.title}</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteConversation(conv.id);
                        if (activeConvId === conv.id) {
                          setActiveConvId(undefined);
                          setMessages([]);
                        }
                        const res = await api.listConversations();
                        setConversations(res.conversations);
                      }}
                      className="rounded p-1 text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </aside>

        {/* Center Chat Pane */}
        <main className="flex min-w-0 flex-1 flex-col bg-[#0b0e14]">
          {(errorBanner || uploadNotice) && (
            <div className="space-y-2 border-b border-slate-800/80 px-5 py-2.5">
              {errorBanner && (
                <div className="flex items-center justify-between rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  <span>{errorBanner}</span>
                  <button
                    type="button"
                    onClick={() => setErrorBanner(null)}
                    className="ml-3 text-rose-300 underline"
                  >
                    Dismiss
                  </button>
                </div>
              )}
              {uploadNotice && (
                <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                  <span>{uploadNotice}</span>
                  <button
                    type="button"
                    onClick={() => setUploadNotice(null)}
                    className="ml-3 text-emerald-300 underline"
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
            {messages.length === 0 ? (
              <div className="mx-auto max-w-2xl pt-8">
                <div className="rounded-2xl border border-slate-800/90 bg-slate-900/50 p-6">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-400">
                    <Sparkles className="h-4 w-4" />
                    Grounded Document Q&A
                  </div>
                  <h2 className="mt-2 text-lg font-semibold text-white">
                    Ask anything across your active documents
                  </h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                    Every answer is synthesized exclusively from active, non-superseded versions in
                    your private vault and linked to exact excerpts and tables. If the answer isn’t
                    in your files, TraceDocs will say so.
                  </p>

                  {documents.length > 0 && (
                    <div className="mt-5 space-y-2">
                      <button
                        type="button"
                        onClick={() => handleAsk('What is in my uploaded documents? Give a concise overview.')}
                        className="w-full rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2.5 text-left text-xs font-medium text-sky-200 transition hover:bg-sky-500/15"
                      >
                        What is in my uploaded documents? Give a concise overview.
                      </button>
                      {allSuggested.map((item) => (
                        <button
                          key={`${item.docId}-${item.question}`}
                          type="button"
                          onClick={() => handleAsk(item.question)}
                          className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-left text-xs text-slate-200 transition hover:border-slate-700"
                        >
                          <span>{item.question}</span>
                          <span className="shrink-0 text-[10px] text-slate-500">{item.title}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-3xl space-y-6">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    {msg.role === 'user' ? (
                      <div className="max-w-[82%] rounded-2xl bg-sky-500/15 border border-sky-500/30 px-4 py-3 text-sm text-slate-100">
                        {msg.content}
                      </div>
                    ) : (
                      <div className="w-full rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
                        {msg.abstained ? (
                          <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                            <div>
                              <span className="font-semibold">Abstained — Insufficient Evidence: </span>
                              <span>{msg.abstentionReason}</span>
                            </div>
                          </div>
                        ) : (
                          <div className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            Grounded in {msg.citations.length} active source
                            {msg.citations.length === 1 ? '' : 's'}
                          </div>
                        )}

                        <MarkdownWithCitations
                          content={msg.content}
                          citations={msg.citations}
                          activeCitationChunkId={selectedCitation?.chunkId}
                          onSelectCitation={(cit) => {
                            setDocumentPreview(null);
                            setSelectedCitation(cit);
                          }}
                        />

                        {msg.citations.length > 0 && (
                          <div className="mt-4 border-t border-slate-800 pt-3">
                            <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              Click a source to inspect exact evidence
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {msg.citations.map((cit) => (
                                <button
                                  key={`${msg.id}-${cit.chunkId}`}
                                  type="button"
                                  onClick={() => {
                                    setDocumentPreview(null);
                                    setSelectedCitation(cit);
                                  }}
                                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] transition ${
                                    selectedCitation?.chunkId === cit.chunkId
                                      ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                                      : 'border-slate-700/80 bg-slate-950/70 text-slate-300 hover:border-sky-500/50'
                                  }`}
                                >
                                  <span className="font-mono font-semibold text-sky-300">
                                    [{cit.index}]
                                  </span>
                                  <span className="max-w-[160px] truncate">{cit.documentTitle}</span>
                                  <span className="text-slate-500">
                                    v{cit.versionNumber} · p.{cit.pageStart}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}

                {asking && (
                  <div className="flex items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900/50 px-5 py-4 text-xs text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                    Searching active chunks & tables, verifying grounding...
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>
            )}
          </div>

          {/* Prompt Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAsk();
            }}
            className="border-t border-slate-800/90 bg-slate-950/80 px-4 py-3 sm:px-8"
          >
            <div className="mx-auto flex max-w-3xl items-end gap-2">
              <textarea
                rows={1}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleAsk();
                  }
                }}
                placeholder={
                  documents.length === 0
                    ? 'Upload a document on the left to start asking questions...'
                    : selectedDocIds.length > 0
                    ? `Ask across ${selectedDocIds.length} selected document(s)...`
                    : 'Ask a plain-language question about your documents...'
                }
                className="flex-1 resize-none rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={asking || !question.trim()}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-sky-500 px-4 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                Ask
              </button>
            </div>
          </form>
        </main>

        {/* Right Source / Brief Inspector */}
        <EvidenceInspector
          selectedCitation={selectedCitation}
          documentPreview={documentPreview}
          loadingPreview={loadingPreview}
          onClose={() => {
            setSelectedCitation(null);
            setDocumentPreview(null);
          }}
          onAskSuggested={(q, docId) => handleAsk(q, docId)}
        />
      </div>

      {/* Hard Delete Confirmation Modal */}
      {confirmDeleteDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
            <h3 className="text-sm font-semibold text-white">
              Permanently delete &ldquo;{confirmDeleteDoc.title}&rdquo;?
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              This performs a hard cascading purge: all versions ({confirmDeleteDoc.versions.length}),
              extracted chunks, vector embeddings, FTS5 search entries, stored files on disk, and
              saved citation excerpts from this file will be permanently erased.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteDoc(null)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="rounded-lg bg-rose-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-400"
              >
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}

      <ProviderModal
        open={providerModalOpen}
        status={providerStatus}
        currentByok={byok}
        onClose={() => setProviderModalOpen(false)}
        onSave={setByok}
      />
    </div>
  );
}
