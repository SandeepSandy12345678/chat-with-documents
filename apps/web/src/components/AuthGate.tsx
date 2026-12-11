'use client';

import { useState } from 'react';
import { ShieldCheck, FileSpreadsheet, GitBranch, Sparkles, Loader2 } from 'lucide-react';
import type { UserDTO } from '@tracedocs/shared';
import { api } from '@/lib/api';

interface AuthGateProps {
  onAuthenticated: (user: UserDTO) => void;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const result =
        mode === 'signup'
          ? await api.signup({ name: name.trim(), email: email.trim(), password })
          : await api.login({ email: email.trim(), password });
      onAuthenticated(result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col justify-center bg-[#090b10] px-4 py-12 text-slate-200 lg:flex-row lg:items-center lg:gap-16 lg:px-12">
      <div className="mx-auto max-w-lg lg:mx-0">
        <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-300">
          <ShieldCheck className="h-3.5 w-3.5" />
          Private, Grounded Document Intelligence
        </div>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          TraceDocs
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-400">
          Upload contracts, policies, manuals, and table-heavy PDFs into an isolated private vault.
          Every answer cites its exact document, version, page, and table—or abstains when evidence
          is missing.
        </p>

        <div className="mt-8 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-800/90 bg-slate-900/50 p-4">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <h2 className="mt-2 text-xs font-semibold uppercase tracking-wider text-slate-200">
              Tenant-Isolated & Hard Delete
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Strict per-user SQL/FTS/vector scoping. Deleting a file purges chunks, indexes, disk
              files, and citation snapshots.
            </p>
          </div>
          <div className="rounded-xl border border-slate-800/90 bg-slate-900/50 p-4">
            <FileSpreadsheet className="h-4 w-4 text-sky-400" />
            <h2 className="mt-2 text-xs font-semibold uppercase tracking-wider text-slate-200">
              Table-Aware PDF Parsing
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Reconstructs multi-column PDF tables into structured Markdown and preserves headers
              across chunks.
            </p>
          </div>
          <div className="rounded-xl border border-slate-800/90 bg-slate-900/50 p-4">
            <GitBranch className="h-4 w-4 text-amber-400" />
            <h2 className="mt-2 text-xs font-semibold uppercase tracking-wider text-slate-200">
              Version Superseding
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Uploading a newer version atomically excludes old versions from search so stale
              clauses never leak.
            </p>
          </div>
          <div className="rounded-xl border border-slate-800/90 bg-slate-900/50 p-4">
            <Sparkles className="h-4 w-4 text-violet-400" />
            <h2 className="mt-2 text-xs font-semibold uppercase tracking-wider text-slate-200">
              Auto-Briefs & Abstention
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Instant document summaries for unfamiliar files, plus strict refusal when sources do
              not back a claim.
            </p>
          </div>
        </div>
      </div>

      <div className="mx-auto mt-10 w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-7 shadow-2xl lg:mx-0 lg:mt-0">
        <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-1">
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError(null);
            }}
            className={`flex-1 rounded-md py-1.5 text-xs font-medium transition ${
              mode === 'signup'
                ? 'bg-slate-800 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Create Account
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`flex-1 rounded-md py-1.5 text-xs font-medium transition ${
              mode === 'login'
                ? 'bg-slate-800 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Sign In
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {mode === 'signup' && (
            <div>
              <label className="block text-xs font-medium text-slate-300">Full Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Sandeep R"
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300">Password</label>
            <input
              type="password"
              required
              minLength={mode === 'signup' ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'signup' ? 'At least 8 characters' : 'Your password'}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-medium text-slate-950 transition hover:bg-sky-400 disabled:opacity-60"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {mode === 'signup' ? 'Create Private Vault' : 'Sign In to Vault'}
          </button>
        </form>
      </div>
    </div>
  );
}
