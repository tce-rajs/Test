import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  GitBranch,
  Loader2,
  Mic,
  MicOff,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { findSimilarIssues, refineLocally } from '../shared/localRefiner';
import {
  confirmAndCreateTask,
  fetchIdentityAndSettings,
  fetchTasks,
  refineTask,
  updateSettings,
} from './api';
import { QuickAccessModal } from './components/QuickAccessModal';
import { SettingsModal } from './components/SettingsModal';
import { TaskFeed } from './components/TaskFeed';
import type {
  AppSettings,
  DeveloperIdentity,
  RefinedTask,
  SettingsUpdatePayload,
  SimilarIssueCandidate,
  TaskIssue,
} from './types';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function getInitialSharePrefill(): { isQuickMode: boolean; initialText: string } {
  if (typeof window === 'undefined') {
    return { isQuickMode: false, initialText: '' };
  }
  const params = new URLSearchParams(window.location.search);
  const isQuickMode = params.get('quick') === '1';
  const parts = [params.get('title'), params.get('text'), params.get('url')]
    .map((p) => p?.trim() || '')
    .filter(Boolean);
  const deduped = Array.from(new Set(parts));
  return { isQuickMode, initialText: deduped.join(' — ') };
}

export function App() {
  const { isQuickMode, initialText } = useMemo(() => getInitialSharePrefill(), []);

  const [developer, setDeveloper] = useState<DeveloperIdentity | null>(null);
  const [settings, setSettings] = useState<AppSettings>({
    repository: 'team/central-tasks (Demo)',
    hasGithubToken: false,
    aiProvider: 'local',
    aiModel: 'built-in-refiner',
    mode: 'demo',
  });

  const [rawInput, setRawInput] = useState(initialText);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [hasManualEdits, setHasManualEdits] = useState(false);
  const [refinedMeta, setRefinedMeta] = useState<Pick<RefinedTask, 'provider' | 'model'> | null>(
    null,
  );
  const [remoteSimilar, setRemoteSimilar] = useState<SimilarIssueCandidate[]>([]);

  const [refining, setRefining] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  const [lastCreated, setLastCreated] = useState<TaskIssue | null>(null);

  const [issues, setIssues] = useState<TaskIssue[]>([]);
  const [issueState, setIssueState] = useState<'open' | 'closed' | 'all'>('open');
  const [feedLoading, setFeedLoading] = useState(!isQuickMode);
  const [feedError, setFeedError] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [quickAccessOpen, setQuickAccessOpen] = useState(false);

  const rawInputRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const speechSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);

  const loadWorkspace = useCallback(async (stateOverride?: 'open' | 'closed' | 'all') => {
    const activeState = stateOverride ?? issueState;
    if (!isQuickMode) setFeedLoading(true);
    setFeedError('');
    try {
      const meRes = await fetchIdentityAndSettings();
      setDeveloper(meRes.developer);
      setSettings(meRes.settings);
      if (!isQuickMode) {
        const tasksRes = await fetchTasks(activeState);
        setIssues(tasksRes.issues);
      }
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to load workspace');
    } finally {
      setFeedLoading(false);
    }
  }, [isQuickMode, issueState]);

  useEffect(() => {
    void loadWorkspace();
    rawInputRef.current?.focus();
    return () => {
      recognitionRef.current?.stop();
    };
  }, [loadWorkspace]);

  // Instant 0ms live preview + automatic debounced LLM upgrade as developer types or speaks
  useEffect(() => {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      setDraftTitle('');
      setDraftDescription('');
      setRefinedMeta(null);
      setRemoteSimilar([]);
      setHasManualEdits(false);
      setRefining(false);
      return;
    }

    if (!hasManualEdits) {
      const instant = refineLocally(trimmed);
      setDraftTitle(instant.title);
      setDraftDescription(instant.description);
      setRefinedMeta({ provider: instant.provider, model: instant.model });
    }

    if (settings.aiProvider === 'local' || hasManualEdits) {
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setRefining(true);
      try {
        const res = await refineTask(trimmed, controller.signal);
        if (!controller.signal.aborted) {
          setDraftTitle(res.refined.title);
          setDraftDescription(res.refined.description);
          setRefinedMeta({ provider: res.refined.provider, model: res.refined.model });
          setRemoteSimilar(res.similarIssues || []);
          setDeveloper(res.developer);
        }
      } catch (err) {
        if (err instanceof Error && err.name !== 'AbortError') {
          setError(err.message);
        }
      } finally {
        if (!controller.signal.aborted) {
          setRefining(false);
        }
      }
    }, 350);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [rawInput, settings.aiProvider, hasManualEdits]);

  const similarIssues = useMemo(() => {
    if (!draftTitle.trim()) return [];
    const localMatches = findSimilarIssues(draftTitle, issues);
    return localMatches.length > 0 ? localMatches : remoteSimilar;
  }, [draftTitle, issues, remoteSimilar]);

  function toggleVoiceCapture() {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    const recognition = new Ctor();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = 'en-US';
    const baseText = rawInput.trim();

    recognition.onresult = (event) => {
      let transcript = '';
      for (let i = 0; i < event.results.length; i += 1) {
        transcript += event.results[i][0].transcript;
      }
      const next = baseText ? `${baseText} ${transcript.trim()}` : transcript.trim();
      setRawInput(next);
      setHasManualEdits(false);
      if (lastCreated) setLastCreated(null);
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

  async function handleRegenerate() {
    const trimmed = rawInput.trim();
    if (!trimmed || refining) return;
    setError('');
    setHasManualEdits(false);

    if (settings.aiProvider === 'local') {
      const instant = refineLocally(trimmed);
      setDraftTitle(instant.title);
      setDraftDescription(instant.description);
      setRefinedMeta({ provider: instant.provider, model: instant.model });
      return;
    }

    setRefining(true);
    try {
      const res = await refineTask(trimmed);
      setDraftTitle(res.refined.title);
      setDraftDescription(res.refined.description);
      setRefinedMeta({ provider: res.refined.provider, model: res.refined.model });
      setRemoteSimilar(res.similarIssues || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to regenerate draft');
    } finally {
      setRefining(false);
    }
  }

  async function handleConfirmAndAdd() {
    const titleToSubmit = draftTitle.trim();
    if (!titleToSubmit || submitting) return;
    setError('');
    setSubmitting(true);
    try {
      const { issue } = await confirmAndCreateTask({
        title: titleToSubmit,
        description: draftDescription,
      });
      setLastCreated(issue);
      setIssues((prev) => [issue, ...prev.filter((item) => item.id !== issue.id)]);
      setRawInput('');
      setDraftTitle('');
      setDraftDescription('');
      setRefinedMeta(null);
      setRemoteSimilar([]);
      setHasManualEdits(false);
      setTimeout(() => rawInputRef.current?.focus(), 20);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create issue');
    } finally {
      setSubmitting(false);
    }
  }

  function handleClear() {
    setRawInput('');
    setDraftTitle('');
    setDraftDescription('');
    setRefinedMeta(null);
    setRemoteSimilar([]);
    setHasManualEdits(false);
    setError('');
    setTimeout(() => rawInputRef.current?.focus(), 20);
  }

  async function handleChangeIssueState(nextState: 'open' | 'closed' | 'all') {
    setIssueState(nextState);
    setFeedLoading(true);
    setFeedError('');
    try {
      const tasksRes = await fetchTasks(nextState);
      setIssues(tasksRes.issues);
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to load tasks');
    } finally {
      setFeedLoading(false);
    }
  }

  async function handleSaveSettings(payload: SettingsUpdatePayload) {
    const res = await updateSettings(payload);
    setDeveloper(res.developer);
    setSettings(res.settings);
    if (!isQuickMode) {
      const tasksRes = await fetchTasks(issueState);
      setIssues(tasksRes.issues);
    }
  }

  function handleShortcutKeyDown(
    e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && draftTitle.trim()) {
      e.preventDefault();
      void handleConfirmAndAdd();
    }
  }

  const hasDraft = rawInput.trim().length > 0;
  const initials = (developer?.displayName || 'D').slice(0, 2).toUpperCase();
  const activeStep = lastCreated ? 3 : hasDraft ? 2 : 1;

  return (
    <div className="min-h-[100dvh] bg-[#0B0D11] pb-[env(safe-area-inset-bottom)] text-zinc-100">
      {/* Minimal Header */}
      <header className="sticky top-0 z-20 border-b border-zinc-800/70 bg-[#0B0D11]/90 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 px-4 py-2.5 sm:px-6 sm:py-3">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
              <Sparkles className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-zinc-100">
              TaskSnap
            </span>
            <span className="hidden items-center gap-1.5 rounded-full border border-zinc-800 bg-[#12151C] px-2.5 py-0.5 text-[11px] text-zinc-400 sm:inline-flex">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  settings.mode === 'github' ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <GitBranch className="h-3 w-3 text-zinc-500" />
              <span className="max-w-[180px] truncate">{settings.repository}</span>
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {developer && (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-zinc-800 bg-[#12151C] py-1 pl-1.5 pr-2.5 text-xs transition hover:border-zinc-700"
                title={`Auto-identified via ${developer.source} (click to change handle)`}
              >
                {developer.avatarUrl ? (
                  <img
                    src={developer.avatarUrl}
                    alt={developer.displayName}
                    className="h-5 w-5 rounded-full"
                  />
                ) : (
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-indigo-500/20 text-[10px] font-semibold text-indigo-300">
                    {initials}
                  </span>
                )}
                <span className="max-w-[110px] truncate font-medium text-zinc-200 sm:max-w-none">
                  @{developer.username}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setQuickAccessOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-800 bg-[#12151C] px-2.5 py-1.5 text-xs text-zinc-300 transition hover:border-zinc-700 hover:text-zinc-100"
              title="IDE, CLI & Mobile shortcuts"
            >
              <Terminal className="h-3.5 w-3.5 text-indigo-400" />
              <span className="hidden sm:inline">Add Anywhere</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-zinc-800 bg-[#12151C] p-1.5 text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200"
              aria-label="Repository and AI settings"
              title="Repository & AI Setup"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Centered Flow */}
      <main
        className={`mx-auto px-3.5 sm:px-6 ${
          isQuickMode ? 'max-w-xl pb-8 pt-4' : 'max-w-3xl pb-16 pt-5 sm:pt-10'
        }`}
      >
        <section aria-label="Quick Task Documentation">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-zinc-100 sm:text-2xl">
                Quick Task Entry
              </h1>
              <p className="mt-0.5 text-xs text-zinc-400 sm:text-sm">
                Describe rough work — AI rephrases it into a clean issue for your approval.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-[#12151C] px-2.5 py-0.5 text-[11px] text-zinc-300 transition hover:border-zinc-700 sm:hidden"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  settings.mode === 'github' ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span className="max-w-[160px] truncate">{settings.repository}</span>
            </button>
          </div>

          {/* Clear 3-step visual workflow bar */}
          <div className="mb-3.5 grid grid-cols-3 gap-1.5 rounded-xl border border-zinc-800/80 bg-[#10131A] p-1.5 text-[11px]">
            {[
              { step: 1, label: '1. Write rough note' },
              { step: 2, label: '2. Rephrase & edit' },
              { step: 3, label: '3. Confirm & Add' },
            ].map((item) => {
              const isCurrent = activeStep === item.step;
              const isDone = activeStep > item.step || (item.step === 3 && Boolean(lastCreated));
              return (
                <div
                  key={item.step}
                  className={`flex items-center justify-center rounded-lg px-2 py-1.5 text-center font-medium transition ${
                    isDone
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : isCurrent
                        ? 'bg-indigo-500/15 text-indigo-200 ring-1 ring-indigo-500/30'
                        : 'text-zinc-500'
                  }`}
                >
                  <span className="truncate">{item.label}</span>
                </div>
              );
            })}
          </div>

          {lastCreated && (
            <div
              role="status"
              className="mb-3.5 flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-sm text-emerald-200"
            >
              <div className="flex min-w-0 items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span className="truncate">
                  Added <strong className="font-semibold">#{lastCreated.number}</strong>:{' '}
                  {lastCreated.title}
                </span>
              </div>
              {lastCreated.mode === 'github' ? (
                <a
                  href={lastCreated.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/30"
                >
                  View <ExternalLink className="h-3 w-3" />
                </a>
              ) : (
                <span className="shrink-0 text-xs text-emerald-300/80">Demo Repo</span>
              )}
            </div>
          )}

          {/* Unified Single-Card Instant Capture + Live Editable Preview */}
          <div className="rounded-2xl border border-zinc-800 bg-[#12151C] p-3.5 shadow-xl shadow-black/30 sm:p-5">
            <div className="relative">
              <textarea
                ref={rawInputRef}
                rows={hasDraft ? 2 : 3}
                value={rawInput}
                onChange={(e) => {
                  setRawInput(e.target.value);
                  if (lastCreated) setLastCreated(null);
                  if (error) setError('');
                }}
                onKeyDown={handleShortcutKeyDown}
                placeholder="Describe what you worked on, paste an error log, or tap mic..."
                aria-label="Rough task description"
                className={`w-full resize-none rounded-xl border border-zinc-800/80 bg-[#0B0D11] px-3.5 py-3 text-base leading-relaxed text-zinc-100 placeholder-zinc-600 focus:border-indigo-500/70 focus:outline-none sm:text-[15px] ${
                  speechSupported ? 'pr-12' : ''
                }`}
              />

              {speechSupported && (
                <button
                  type="button"
                  onClick={toggleVoiceCapture}
                  aria-label={listening ? 'Stop voice input' : 'Dictate task with voice'}
                  title={listening ? 'Stop listening' : 'Speak rough task'}
                  className={`absolute right-2.5 top-2.5 flex h-9 w-9 items-center justify-center rounded-lg border transition ${
                    listening
                      ? 'border-red-500/50 bg-red-500/20 text-red-300 animate-pulse'
                      : 'border-zinc-800 bg-zinc-900/90 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                  }`}
                >
                  {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>
              )}
            </div>

            {!hasDraft ? (
              <div className="mt-2.5 flex items-center justify-between text-xs text-zinc-500">
                <span>Type or speak — preview generates instantly</span>
                <span className="hidden sm:inline">
                  <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 text-[11px] text-zinc-300">Ctrl</kbd> +{' '}
                  <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 text-[11px] text-zinc-300">Enter</kbd> to add
                </span>
              </div>
            ) : (
              <div className="mt-3.5 space-y-3 border-t border-zinc-800/80 pt-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/10 px-2.5 py-0.5 text-[11px] font-medium text-indigo-300">
                      {refining ? (
                        <>
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Refining with {settings.aiProvider}...
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-3 w-3" />
                          {refinedMeta?.provider === 'local'
                            ? 'Instant AI Draft'
                            : `Refined via ${refinedMeta?.provider || settings.aiProvider}`}
                        </>
                      )}
                    </span>
                    {hasManualEdits && (
                      <span className="text-[11px] text-zinc-500">Edited</span>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleRegenerate()}
                      disabled={refining || submitting}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/80 px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:border-indigo-500/50 hover:text-white disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${refining ? 'animate-spin' : ''}`} />
                      Rephrase
                    </button>
                    <button
                      type="button"
                      onClick={handleClear}
                      disabled={submitting}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 py-1 text-xs text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Clear
                    </button>
                  </div>
                </div>

                {similarIssues.length > 0 && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>
                      Similar open issue:{' '}
                      {similarIssues.map((s, idx) => (
                        <span key={s.number}>
                          {idx > 0 ? ', ' : ''}
                          <strong>#{s.number}</strong> {s.title}
                        </span>
                      ))}
                    </span>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="task-title-input"
                    className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-zinc-500"
                  >
                    Issue Title (Editable)
                  </label>
                  <input
                    id="task-title-input"
                    type="text"
                    value={draftTitle}
                    onChange={(e) => {
                      setDraftTitle(e.target.value);
                      setHasManualEdits(true);
                    }}
                    onKeyDown={handleShortcutKeyDown}
                    className="w-full rounded-xl border border-zinc-800 bg-[#0B0D11] px-3.5 py-2.5 text-base font-medium text-zinc-100 focus:border-indigo-500/70 focus:outline-none sm:py-2 sm:text-sm"
                  />
                </div>

                <div>
                  <label
                    htmlFor="task-description-input"
                    className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-zinc-500"
                  >
                    Issue Description (Editable Markdown)
                  </label>
                  <textarea
                    id="task-description-input"
                    rows={5}
                    value={draftDescription}
                    onChange={(e) => {
                      setDraftDescription(e.target.value);
                      setHasManualEdits(true);
                    }}
                    onKeyDown={handleShortcutKeyDown}
                    className="w-full resize-y rounded-xl border border-zinc-800 bg-[#0B0D11] px-3.5 py-2.5 font-mono text-sm leading-relaxed text-zinc-200 focus:border-indigo-500/70 focus:outline-none sm:text-xs"
                  />
                </div>

                {error && (
                  <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                    {error}
                  </p>
                )}

                <div className="flex flex-col-reverse gap-2.5 pt-0.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="text-center text-xs text-zinc-500 sm:text-left">
                    {settings.mode === 'github' ? (
                      <span>
                        Creates GitHub Issue in{' '}
                        <strong className="font-medium text-emerald-300">
                          {settings.repository}
                        </strong>{' '}
                        as <span className="text-zinc-300">@{developer?.username || 'developer'}</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSettingsOpen(true)}
                        className="text-amber-300/90 underline decoration-amber-500/40 underline-offset-2 transition hover:text-amber-200"
                      >
                        Local Demo mode — click to connect GitHub Token for {settings.repository}
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleConfirmAndAdd()}
                    disabled={!draftTitle.trim() || submitting}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 shadow-sm shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Adding...
                      </>
                    ) : (
                      <>
                        <Check className="h-4 w-4 stroke-[2.5]" />
                        Confirm &amp; Add
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Secondary Centralized Task Tracking Feed (hidden in ?quick=1 popout mode) */}
        {!isQuickMode && (
          <TaskFeed
            issues={issues}
            developer={developer}
            issueState={issueState}
            onChangeIssueState={(next) => void handleChangeIssueState(next)}
            loading={feedLoading}
            error={feedError}
            onRefresh={() => void loadWorkspace()}
          />
        )}
      </main>

      <QuickAccessModal
        open={quickAccessOpen}
        onClose={() => setQuickAccessOpen(false)}
      />

      <SettingsModal
        key={`${settings.repository}-${settings.aiProvider}-${settingsOpen}`}
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onSave={handleSaveSettings}
      />
    </div>
  );
}

export default App;
