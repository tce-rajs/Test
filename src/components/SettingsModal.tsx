import { useState } from 'react';
import { X, Github, Sparkles, RotateCcw, User } from 'lucide-react';
import { getSavedDeveloperHandle, setSavedDeveloperHandle } from '../api';
import type { AIProvider, AppSettings, SettingsUpdatePayload } from '../types';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (payload: SettingsUpdatePayload) => Promise<void>;
}

export function SettingsModal({ open, settings, onClose, onSave }: SettingsModalProps) {
  const [developerHandle, setDeveloperHandle] = useState(() => getSavedDeveloperHandle());
  const [repository, setRepository] = useState(
    settings.mode === 'github' ? settings.repository : '',
  );
  const [githubToken, setGithubToken] = useState('');
  const [aiProvider, setAiProvider] = useState<AIProvider>(settings.aiProvider);
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [openaiApiKey, setOpenaiApiKey] = useState('');
  const [anthropicApiKey, setAnthropicApiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      setSavedDeveloperHandle(developerHandle);
      const payload: SettingsUpdatePayload = {
        aiProvider,
      };
      if (repository.trim()) payload.repository = repository.trim();
      if (githubToken.trim()) payload.githubToken = githubToken.trim();
      if (geminiApiKey.trim()) payload.geminiApiKey = geminiApiKey.trim();
      if (openaiApiKey.trim()) payload.openaiApiKey = openaiApiKey.trim();
      if (anthropicApiKey.trim()) payload.anthropicApiKey = anthropicApiKey.trim();

      await onSave(payload);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save configuration');
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    setError('');
    setSaving(true);
    try {
      setSavedDeveloperHandle('');
      setDeveloperHandle('');
      await onSave({ reset: true });
      setRepository('');
      setGithubToken('');
      setGeminiApiKey('');
      setOpenaiApiKey('');
      setAnthropicApiKey('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset configuration');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 px-3 pb-3 pt-10 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
    >
      <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-zinc-800 bg-[#12151C] p-5 shadow-2xl sm:p-6">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 id="settings-title" className="text-base font-semibold text-zinc-100">
              Team Repository &amp; AI Setup
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Optional — works in Local Demo mode without keys.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
            aria-label="Close setup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2 rounded-xl border border-zinc-800/80 bg-[#0D1016] p-3.5">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
              <User className="h-3.5 w-3.5 text-indigo-400" />
              Device Developer Handle (Mobile / Browser)
            </div>
            <input
              type="text"
              value={developerHandle}
              onChange={(e) => setDeveloperHandle(e.target.value)}
              placeholder="e.g. @alex-dev (leave blank to auto-detect)"
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-base text-zinc-100 placeholder-zinc-600 focus:border-indigo-500 focus:outline-none sm:text-sm"
            />
          </div>

          <div className="space-y-3 rounded-xl border border-zinc-800/80 bg-[#0D1016] p-3.5">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
              <Github className="h-3.5 w-3.5 text-indigo-400" />
              Centralized GitHub Repository
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">
                Repository (<code className="text-zinc-300">owner/repo</code>)
              </label>
              <input
                type="text"
                value={repository}
                onChange={(e) => setRepository(e.target.value)}
                placeholder="acme-org/team-tasks"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-base text-zinc-100 placeholder-zinc-600 focus:border-indigo-500 focus:outline-none sm:text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">
                GitHub Token {settings.hasGithubToken ? '(configured — leave blank to keep)' : '(PAT with issues write)'}
              </label>
              <input
                type="password"
                value={githubToken}
                onChange={(e) => setGithubToken(e.target.value)}
                placeholder="ghp_... or github_pat_..."
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-base text-zinc-100 placeholder-zinc-600 focus:border-indigo-500 focus:outline-none sm:text-sm"
              />
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-zinc-800/80 bg-[#0D1016] p-3.5">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
              <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
              AI Refiner Provider
            </div>
            <div>
              <select
                value={aiProvider}
                onChange={(e) => setAiProvider(e.target.value as AIProvider)}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-base text-zinc-100 focus:border-indigo-500 focus:outline-none sm:text-sm"
              >
                <option value="local">Built-in Local Refiner (No API key needed)</option>
                <option value="gemini">Google Gemini</option>
                <option value="openai">OpenAI / Compatible</option>
                <option value="anthropic">Anthropic Claude</option>
              </select>
            </div>

            {aiProvider === 'gemini' && (
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Gemini API Key</label>
                <input
                  type="password"
                  value={geminiApiKey}
                  onChange={(e) => setGeminiApiKey(e.target.value)}
                  placeholder="AIza..."
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-base text-zinc-100 placeholder-zinc-600 focus:border-indigo-500 focus:outline-none sm:text-sm"
                />
              </div>
            )}

            {aiProvider === 'openai' && (
              <div>
                <label className="mb-1 block text-xs text-zinc-400">OpenAI API Key</label>
                <input
                  type="password"
                  value={openaiApiKey}
                  onChange={(e) => setOpenaiApiKey(e.target.value)}
                  placeholder="sk-..."
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-base text-zinc-100 placeholder-zinc-600 focus:border-indigo-500 focus:outline-none sm:text-sm"
                />
              </div>
            )}

            {aiProvider === 'anthropic' && (
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Anthropic API Key</label>
                <input
                  type="password"
                  value={anthropicApiKey}
                  onChange={(e) => setAnthropicApiKey(e.target.value)}
                  placeholder="sk-ant-..."
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-base text-zinc-100 placeholder-zinc-600 focus:border-indigo-500 focus:outline-none sm:text-sm"
                />
              </div>
            )}
          </div>

          {error && (
            <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={handleReset}
              disabled={saving}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-lg px-3.5 py-2 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] rounded-lg bg-indigo-500 px-4 py-2 text-xs font-medium text-white transition hover:bg-indigo-400 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
