'use client';

import { useState } from 'react';
import { X, KeyRound, CheckCircle2 } from 'lucide-react';
import type { ProviderStatusDTO } from '@tracedocs/shared';
import type { ByokConfig } from '@/lib/api';

interface ProviderModalProps {
  open: boolean;
  status: ProviderStatusDTO | null;
  currentByok: ByokConfig | null;
  onClose: () => void;
  onSave: (config: ByokConfig | null) => void;
}

export function ProviderModal({
  open,
  status,
  currentByok,
  onClose,
  onSave,
}: ProviderModalProps) {
  const [provider, setProvider] = useState<'gemini' | 'openai' | 'ollama'>(
    currentByok?.provider ?? 'gemini'
  );
  const [apiKey, setApiKey] = useState(currentByok?.apiKey ?? '');
  const [model, setModel] = useState(currentByok?.model ?? '');
  const [baseUrl, setBaseUrl] = useState(currentByok?.baseUrl ?? '');

  if (!open) return null;

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!apiKey.trim() && !baseUrl.trim()) {
      onSave(null);
    } else {
      onSave({
        provider,
        apiKey: apiKey.trim(),
        model: model.trim(),
        baseUrl: baseUrl.trim(),
      });
    }
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-white">LLM Provider Configuration</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs">
          <div className="flex items-center justify-between text-slate-300">
            <span>Server `.env` status:</span>
            {status?.hasServerKey ? (
              <span className="inline-flex items-center gap-1 font-medium text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {status.activeProvider.toUpperCase()} ({status.modelName})
              </span>
            ) : (
              <span className="text-amber-300">No server key detected</span>
            )}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">
            Keys entered here stay in browser session memory only and are forwarded per request to
            your local Express backend.
          </p>
        </div>

        <form onSubmit={handleSave} className="mt-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-300">Provider</label>
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value as 'gemini' | 'openai' | 'ollama')}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
            >
              <option value="gemini">Google Gemini</option>
              <option value="openai">OpenAI (or OpenAI-compatible)</option>
              <option value="ollama">Local Ollama</option>
            </select>
          </div>

          {provider !== 'ollama' ? (
            <div>
              <label className="block text-xs font-medium text-slate-300">
                Session API Key (optional if `.env` configured)
              </label>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={provider === 'gemini' ? 'AIza...' : 'sk-...'}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-slate-300">Ollama Base URL</label>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="http://localhost:11434"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>
          )}

          {provider === 'openai' && (
            <div>
              <label className="block text-xs font-medium text-slate-300">
                Custom Base URL (optional, e.g. Groq/OpenRouter)
              </label>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300">
              Model Override (optional)
            </label>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={
                provider === 'gemini'
                  ? 'gemini-2.5-flash'
                  : provider === 'openai'
                  ? 'gpt-4o-mini'
                  : 'llama3.2'
              }
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setApiKey('');
                setModel('');
                setBaseUrl('');
                onSave(null);
                onClose();
              }}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              Use Server Default
            </button>
            <button
              type="submit"
              className="rounded-lg bg-sky-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
            >
              Apply
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
