import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Mic,
  MicOff,
  RefreshCw,
  Settings,
  Sparkles,
} from 'lucide-react';
import { refineLocally } from '../shared/localRefiner';
import { computeTaskSimilarity } from '../shared/taskAnalyzer';
import {
  approveAndPushTask,
  fetchIdentityAndSettings,
  fetchTasks,
  mergeBranch,
  refineTask,
  updateSettings,
} from './api';
import { SettingsModal } from './components/SettingsModal';
import { TaskFeed } from './components/TaskFeed';
import type {
  AppSettings,
  DeveloperIdentity,
  PushTaskResult,
  SettingsUpdatePayload,
  SimilarIssueCandidate,
  TaskDocument,
  TeamAnalysisReport,
} from './types';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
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
  return { isQuickMode, initialText: Array.from(new Set(parts)).join(' — ') };
}

export function App() {
  const { isQuickMode, initialText } = useMemo(() => getInitialSharePrefill(), []);

  const [developer, setDeveloper] = useState<DeveloperIdentity | null>(null);
  const [targetBranch, setTargetBranch] = useState('tasks/developer');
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
  const [remoteSimilar, setRemoteSimilar] = useState<SimilarIssueCandidate[]>([]);

  const [refining, setRefining] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  const [lastPushed, setLastPushed] = useState<PushTaskResult | null>(null);

  const [tasks, setTasks] = useState<TaskDocument[]>([]);
  const [analysis, setAnalysis] = useState<TeamAnalysisReport | null>(null);
  const [feedLoading, setFeedLoading] = useState(!isQuickMode);
  const [feedError, setFeedError] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);

  const rawInputRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const speechSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);

  const loadWorkspace = useCallback(async () => {
    if (!isQuickMode) setFeedLoading(true);
    setFeedError('');
    try {
      const meRes = await fetchIdentityAndSettings();
      setDeveloper(meRes.developer);
      setTargetBranch(meRes.branch);
      setSettings(meRes.settings);
      if (!isQuickMode) {
        const tasksRes = await fetchTasks('all');
        setTasks(tasksRes.tasks);
        setAnalysis(tasksRes.analysis);
      }
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to load workspace');
    } finally {
      setFeedLoading(false);
    }
  }, [isQuickMode]);

  useEffect(() => {
    void loadWorkspace();
    rawInputRef.current?.focus();
    return () => {
      recognitionRef.current?.stop();
    };
  }, [loadWorkspace]);

  // Instant 0ms live draft + optional LLM upgrade
  useEffect(() => {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      setDraftTitle('');
      setDraftDescription('');
      setRemoteSimilar([]);
      setHasManualEdits(false);
      setRefining(false);
      return;
    }

    if (!hasManualEdits) {
      const instant = refineLocally(trimmed);
      setDraftTitle(instant.title);
      setDraftDescription(instant.description);
    }

    if (settings.aiProvider === 'local' || hasManualEdits) {
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setRefining(true);
      try {
        const res = await refineTask({ rawInput: trimmed }, controller.signal);
        if (!controller.signal.aborted) {
          setDraftTitle(res.refined.title);
          setDraftDescription(res.refined.description);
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

  const duplicateWarnings = useMemo(() => {
    if (!draftTitle.trim()) return [];
    const probe: TaskDocument = {
      id: 'draft',
      title: draftTitle,
      description: draftDescription,
      author: developer?.username || 'me',
      branch: targetBranch,
      status: 'open',
      createdAt: new Date().toISOString(),
      filename: 'draft.md',
      source: 'branch',
    };
    const localMatches = tasks
      .map((t) => ({ task: t, score: computeTaskSimilarity(probe, t) }))
      .filter((m) => m.score >= 0.35)
      .sort((a, b) => b.score - a.score)
      .slice(0, 2);

    if (localMatches.length > 0) {
      return localMatches.map((m) => ({
        title: m.task.title,
        branch: m.task.source === 'main' ? 'main' : m.task.branch,
      }));
    }

    return remoteSimilar.map((s) => ({ title: s.title, branch: 'repo' }));
  }, [draftTitle, draftDescription, developer?.username, targetBranch, tasks, remoteSimilar]);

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
      if (lastPushed) setLastPushed(null);
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

  async function handleRephrase() {
    const trimmed = rawInput.trim();
    if (!trimmed || refining) return;
    setError('');
    setHasManualEdits(false);

    if (settings.aiProvider === 'local') {
      const instant = refineLocally(trimmed);
      setDraftTitle(instant.title);
      setDraftDescription(instant.description);
      return;
    }

    setRefining(true);
    try {
      const res = await refineTask({ rawInput: trimmed });
      setDraftTitle(res.refined.title);
      setDraftDescription(res.refined.description);
      setRemoteSimilar(res.similarIssues || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rephrase');
    } finally {
      setRefining(false);
    }
  }

  async function handleAddTodo() {
    const titleToSubmit = draftTitle.trim();
    if (!titleToSubmit || submitting) return;
    setError('');
    setSubmitting(true);
    try {
      const pushed = await approveAndPushTask({
        title: titleToSubmit,
        description: draftDescription,
        branch: targetBranch,
      });
      setLastPushed(pushed);
      setRawInput('');
      setDraftTitle('');
      setDraftDescription('');
      setRemoteSimilar([]);
      setHasManualEdits(false);
      await loadWorkspace();
      setTimeout(() => rawInputRef.current?.focus(), 20);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to push todo');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveSettings(payload: SettingsUpdatePayload) {
    const res = await updateSettings(payload);
    setDeveloper(res.developer);
    setTargetBranch(res.branch);
    setSettings(res.settings);
    if (!isQuickMode) {
      const tasksRes = await fetchTasks('all');
      setTasks(tasksRes.tasks);
      setAnalysis(tasksRes.analysis);
    }
  }

  async function handleMergeBranch(branch: string) {
    await mergeBranch(branch);
    await loadWorkspace();
  }

  function handleShortcutKeyDown(
    e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && draftTitle.trim()) {
      e.preventDefault();
      void handleAddTodo();
    }
  }

  const hasDraft = rawInput.trim().length > 0;
  const initials = (developer?.displayName || 'D').slice(0, 2).toUpperCase();

  return (
    <div className="min-h-[100dvh] bg-[#0B0D11] pb-[env(safe-area-inset-bottom)] text-zinc-100">
      {/* Ultra-Simple Header */}
      <header className="sticky top-0 z-20 border-b border-zinc-800/70 bg-[#0B0D11]/90 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-400">
              <Sparkles className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold text-zinc-100">TaskSnap</span>
          </div>

          <div className="flex items-center gap-2">
            {developer && (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-zinc-800 bg-[#12151C] py-1 pl-1.5 pr-3 text-xs transition hover:border-zinc-700"
                title="Change your name or connect GitHub"
              >
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-indigo-500/20 text-[10px] font-semibold text-indigo-300">
                  {initials}
                </span>
                <span className="font-medium text-zinc-200">@{developer.username}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-zinc-800 bg-[#12151C] text-zinc-400 transition hover:text-zinc-200"
              aria-label="Settings"
              title="Setup GitHub & AI"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Single-Focus Card */}
      <main className="mx-auto max-w-2xl px-4 pb-16 pt-6 sm:px-6 sm:pt-10">
        <section aria-label="Add Todo">
          <div className="mb-3">
            <h1 className="text-xl font-semibold tracking-tight text-zinc-100 sm:text-2xl">
              Add a Team Todo
            </h1>
            <p className="mt-0.5 text-xs text-zinc-400 sm:text-sm">
              Type roughly → check AI wording → click <strong>Add Todo</strong> (pushes to{' '}
              <code className="text-indigo-300">{targetBranch}</code>).
            </p>
          </div>

          {lastPushed && (
            <div
              role="status"
              className="mb-3.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-sm text-emerald-200"
            >
              <div className="flex min-w-0 items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span className="truncate">
                  Added to <strong>{lastPushed.task.branch}</strong>: {lastPushed.task.title}
                </span>
              </div>
              {lastPushed.prUrl && (
                <a
                  href={lastPushed.prUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-500/30"
                >
                  View PR <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          )}

          <div className="rounded-2xl border border-zinc-800 bg-[#12151C] p-4 shadow-xl shadow-black/30">
            <div className="relative">
              <textarea
                ref={rawInputRef}
                rows={hasDraft ? 2 : 3}
                value={rawInput}
                onChange={(e) => {
                  setRawInput(e.target.value);
                  if (lastPushed) setLastPushed(null);
                  if (error) setError('');
                }}
                onKeyDown={handleShortcutKeyDown}
                placeholder="What do you need to do? (e.g. fix login crash when user clicks submit without email)"
                aria-label="Rough todo input"
                className={`w-full resize-none rounded-xl border border-zinc-800/80 bg-[#0B0D11] px-3.5 py-3 text-base leading-relaxed text-zinc-100 placeholder-zinc-600 focus:border-indigo-500/70 focus:outline-none sm:text-[15px] ${
                  speechSupported ? 'pr-12' : ''
                }`}
              />

              {speechSupported && (
                <button
                  type="button"
                  onClick={toggleVoiceCapture}
                  aria-label={listening ? 'Stop voice input' : 'Speak todo'}
                  className={`absolute right-2.5 top-2.5 flex h-9 w-9 items-center justify-center rounded-lg border transition ${
                    listening
                      ? 'animate-pulse border-red-500/50 bg-red-500/20 text-red-300'
                      : 'border-zinc-800 bg-zinc-900/90 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>
              )}
            </div>

            {hasDraft && (
              <div className="mt-3.5 space-y-3 border-t border-zinc-800/80 pt-3.5">
                {duplicateWarnings.length > 0 && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>
                      Already added:{' '}
                      {duplicateWarnings.map((d, idx) => (
                        <span key={`${d.branch}-${d.title}`}>
                          {idx > 0 ? ', ' : ''}
                          <strong>{d.title}</strong> ({d.branch})
                        </span>
                      ))}
                    </span>
                  </div>
                )}

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label
                      htmlFor="task-title-input"
                      className="text-[11px] font-medium uppercase tracking-wider text-zinc-500"
                    >
                      Title (Editable)
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleRephrase()}
                      disabled={refining || submitting}
                      className="inline-flex items-center gap-1 text-xs text-indigo-300 hover:text-indigo-200 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${refining ? 'animate-spin' : ''}`} />
                      Rephrase
                    </button>
                  </div>
                  <input
                    id="task-title-input"
                    type="text"
                    value={draftTitle}
                    onChange={(e) => {
                      setDraftTitle(e.target.value);
                      setHasManualEdits(true);
                    }}
                    onKeyDown={handleShortcutKeyDown}
                    className="w-full rounded-xl border border-zinc-800 bg-[#0B0D11] px-3.5 py-2 text-base font-medium text-zinc-100 focus:border-indigo-500/70 focus:outline-none sm:text-sm"
                  />
                </div>

                <div>
                  <label
                    htmlFor="task-description-input"
                    className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-zinc-500"
                  >
                    Description (Editable)
                  </label>
                  <textarea
                    id="task-description-input"
                    rows={4}
                    value={draftDescription}
                    onChange={(e) => {
                      setDraftDescription(e.target.value);
                      setHasManualEdits(true);
                    }}
                    onKeyDown={handleShortcutKeyDown}
                    className="w-full resize-y rounded-xl border border-zinc-800 bg-[#0B0D11] px-3.5 py-2 font-mono text-sm leading-relaxed text-zinc-200 focus:border-indigo-500/70 focus:outline-none sm:text-xs"
                  />
                </div>

                {error && (
                  <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                    {error}
                  </p>
                )}

                <div className="flex flex-col-reverse gap-2 pt-0.5 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-center text-xs text-zinc-500 sm:text-left">
                    {settings.mode === 'github' ? (
                      <>
                        Saves to <strong className="text-zinc-300">{targetBranch}</strong> in{' '}
                        {settings.repository}
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSettingsOpen(true)}
                        className="text-amber-300/90 underline underline-offset-2"
                      >
                        Demo mode — connect GitHub token for {settings.repository}
                      </button>
                    )}
                  </span>

                  <button
                    type="button"
                    onClick={() => void handleAddTodo()}
                    disabled={!draftTitle.trim() || submitting}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50 sm:w-auto"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      <>
                        <Check className="h-4 w-4 stroke-[2.5]" />
                        Add Todo
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {!isQuickMode && (
          <TaskFeed
            tasks={tasks}
            analysis={analysis}
            developer={developer}
            loading={feedLoading}
            error={feedError}
            onRefresh={() => void loadWorkspace()}
            onMergeBranch={handleMergeBranch}
          />
        )}
      </main>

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
