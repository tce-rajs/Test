import { useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  GitMerge,
  RefreshCw,
} from 'lucide-react';
import type { DeveloperIdentity, TaskDocument, TeamAnalysisReport } from '../types';

interface TaskFeedProps {
  tasks: TaskDocument[];
  analysis: TeamAnalysisReport | null;
  developer: DeveloperIdentity | null;
  loading: boolean;
  error: string;
  onRefresh: () => void;
  onMergeBranch: (branch: string) => Promise<void>;
}

export function TaskFeed({
  tasks,
  analysis,
  developer,
  loading,
  error,
  onRefresh,
  onMergeBranch,
}: TaskFeedProps) {
  const [onlyMine, setOnlyMine] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [mergingBranch, setMergingBranch] = useState<string | null>(null);

  const visibleTasks = onlyMine && developer
    ? tasks.filter((t) => t.author.toLowerCase() === developer.username.toLowerCase())
    : tasks;

  const pendingBranches = (analysis?.byAuthor || []).filter((a) => a.pendingMerge > 0);
  const duplicates = analysis?.duplicateClusters || [];

  async function handleMerge(branch: string) {
    setMergingBranch(branch);
    try {
      await onMergeBranch(branch);
    } finally {
      setMergingBranch(null);
    }
  }

  return (
    <section aria-label="Team Todos" className="mt-8">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Team Todos ({visibleTasks.length})
        </h2>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setOnlyMine((v) => !v)}
            className={`rounded-lg border px-2.5 py-1 text-xs transition ${
              onlyMine
                ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
                : 'border-zinc-800 bg-[#11141B] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {onlyMine ? 'Mine only' : 'All team'}
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="Refresh"
            className="rounded-lg border border-zinc-800 bg-[#11141B] p-1.5 text-zinc-400 transition hover:text-zinc-200 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          {error}
        </div>
      )}

      {/* Simple duplicate notice — only appears when duplicates exist */}
      {duplicates.length > 0 && (
        <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          <div className="mb-1 flex items-center gap-1.5 font-medium">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
            {duplicates.length} duplicate group{duplicates.length > 1 ? 's' : ''} found across team:
          </div>
          <ul className="space-y-1 pl-5 text-amber-100/90">
            {duplicates.map((cluster) => (
              <li key={cluster.id} className="list-disc">
                {cluster.tasks.map((t) => `"${t.title}" (@${t.author})`).join('  ↔  ')}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Simple merge bar — only appears when developer branches have unmerged todos */}
      {pendingBranches.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-[#10131A] px-3.5 py-2.5 text-xs">
          <span className="text-zinc-400">Ready to merge into main:</span>
          <div className="flex flex-wrap items-center gap-2">
            {pendingBranches.map((b) => (
              <button
                key={b.branch}
                type="button"
                onClick={() => void handleMerge(b.branch)}
                disabled={mergingBranch === b.branch}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 px-2.5 py-1 text-[11px] font-medium text-indigo-200 transition hover:bg-indigo-500/30 disabled:opacity-50"
              >
                <GitMerge className="h-3 w-3" />
                {mergingBranch === b.branch
                  ? 'Merging...'
                  : `Merge ${b.branch} (${b.pendingMerge})`}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-zinc-800/80 bg-[#10131A]/80">
        {visibleTasks.length === 0 ? (
          <div className="px-5 py-7 text-center text-xs text-zinc-500">
            {loading ? 'Loading todos...' : 'No todos yet. Add your first one above.'}
          </div>
        ) : (
          <ul className="divide-y divide-zinc-800/70">
            {visibleTasks.map((task) => {
              const isExpanded = expandedId === task.id;
              return (
                <li key={`${task.branch}-${task.id}`} className="transition hover:bg-zinc-900/40">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : task.id)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                      )}
                      <span className="truncate text-sm font-medium text-zinc-200">
                        {task.title}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2 text-xs">
                      <span className="text-zinc-400">@{task.author}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${
                          task.source === 'main'
                            ? 'bg-emerald-500/10 text-emerald-300'
                            : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {task.source === 'main' ? 'merged' : task.branch}
                      </span>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="border-t border-zinc-800/50 bg-[#0C0E14] px-9 py-3">
                      <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-zinc-300">
                        {task.description || 'No description.'}
                      </pre>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
