import { useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  CircleDot,
  ExternalLink,
  GitBranch,
  GitMerge,
  RefreshCw,
  Search,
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

function formatRelativeTime(isoDate: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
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
  const [viewMode, setViewMode] = useState<'tasks' | 'analyze'>('tasks');
  const [ownerFilter, setOwnerFilter] = useState<'team' | 'mine'>('team');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'main' | 'branch'>('all');
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [mergingBranch, setMergingBranch] = useState<string | null>(null);

  const normalizedQuery = query.trim().toLowerCase();
  const visibleTasks = tasks.filter((task) => {
    if (ownerFilter === 'mine' && developer) {
      if (task.author.toLowerCase() !== developer.username.toLowerCase()) return false;
    }
    if (sourceFilter !== 'all' && task.source !== sourceFilter) return false;
    if (!normalizedQuery) return true;
    return (
      task.title.toLowerCase().includes(normalizedQuery) ||
      task.description.toLowerCase().includes(normalizedQuery) ||
      task.author.toLowerCase().includes(normalizedQuery) ||
      task.branch.toLowerCase().includes(normalizedQuery)
    );
  });

  async function handleMerge(branch: string) {
    setMergingBranch(branch);
    try {
      await onMergeBranch(branch);
    } finally {
      setMergingBranch(null);
    }
  }

  const dupCount = analysis?.duplicateClusters.length ?? 0;

  return (
    <section aria-label="Team Todos and Branch Analyzer" className="mt-10">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-zinc-800 bg-[#11141B] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('tasks')}
              className={`rounded-md px-3 py-1 font-medium transition ${
                viewMode === 'tasks'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              All Todos ({tasks.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('analyze')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition ${
                viewMode === 'analyze'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Analyze &amp; Duplicates
              {dupCount > 0 && (
                <span className="rounded-full bg-amber-500/20 px-1.5 py-0.2 text-[10px] font-semibold text-amber-300">
                  {dupCount}
                </span>
              )}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {viewMode === 'tasks' && (
            <>
              <div className="inline-flex rounded-lg border border-zinc-800 bg-[#11141B] p-0.5 text-xs">
                {(['all', 'main', 'branch'] as const).map((src) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() => setSourceFilter(src)}
                    className={`rounded-md px-2 py-1 capitalize transition ${
                      sourceFilter === src
                        ? 'bg-zinc-800 text-zinc-100'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {src === 'branch' ? 'Branches' : src}
                  </button>
                ))}
              </div>

              <div className="inline-flex rounded-lg border border-zinc-800 bg-[#11141B] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setOwnerFilter('team')}
                  className={`rounded-md px-2 py-1 transition ${
                    ownerFilter === 'team'
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Team
                </button>
                <button
                  type="button"
                  onClick={() => setOwnerFilter('mine')}
                  className={`rounded-md px-2 py-1 transition ${
                    ownerFilter === 'mine'
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Mine
                </button>
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter..."
                  className="w-32 rounded-lg border border-zinc-800 bg-[#11141B] py-1 pl-8 pr-2.5 text-xs text-zinc-200 placeholder-zinc-500 transition-all focus:w-44 focus:border-zinc-600 focus:outline-none"
                />
              </div>
            </>
          )}

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="Refresh branches and analysis"
            className="rounded-lg border border-zinc-800 bg-[#11141B] p-1.5 text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200 disabled:opacity-50"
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

      {viewMode === 'analyze' && analysis ? (
        <div className="space-y-4">
          {/* Summary metrics */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-zinc-800/80 bg-[#10131A] p-3">
              <div className="text-[11px] text-zinc-500">Total Team Todos</div>
              <div className="mt-1 text-lg font-semibold text-zinc-100">{analysis.totalTasks}</div>
            </div>
            <div className="rounded-xl border border-zinc-800/80 bg-[#10131A] p-3">
              <div className="text-[11px] text-zinc-500">Merged on main</div>
              <div className="mt-1 text-lg font-semibold text-emerald-400">{analysis.mergedCount}</div>
            </div>
            <div className="rounded-xl border border-zinc-800/80 bg-[#10131A] p-3">
              <div className="text-[11px] text-zinc-500">Pending Branch Merge</div>
              <div className="mt-1 text-lg font-semibold text-indigo-300">
                {analysis.unmergedBranchCount}
              </div>
            </div>
            <div className="rounded-xl border border-zinc-800/80 bg-[#10131A] p-3">
              <div className="text-[11px] text-zinc-500">Duplicate Clusters</div>
              <div className="mt-1 text-lg font-semibold text-amber-300">
                {analysis.duplicateClusters.length}
              </div>
            </div>
          </div>

          {/* Duplicate Clusters */}
          <div className="rounded-xl border border-zinc-800/80 bg-[#10131A] p-4">
            <h3 className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              Duplicate / Overlapping Todos Across Branches
            </h3>
            {analysis.duplicateClusters.length === 0 ? (
              <p className="text-xs text-zinc-500">
                No duplicate todos detected across main or individual branches.
              </p>
            ) : (
              <div className="space-y-2.5">
                {analysis.duplicateClusters.map((cluster) => (
                  <div
                    key={cluster.id}
                    className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3"
                  >
                    <div className="mb-1.5 text-[11px] font-medium text-amber-300">
                      {Math.round(cluster.score * 100)}% overlap across {cluster.tasks.length} tasks
                    </div>
                    <ul className="space-y-1 text-xs text-zinc-200">
                      {cluster.tasks.map((item) => (
                        <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium">{item.title}</span>
                          <span className="font-mono text-[11px] text-zinc-400">
                            @{item.author} · {item.source === 'main' ? 'main' : item.branch}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Developer Branches */}
          <div className="rounded-xl border border-zinc-800/80 bg-[#10131A] p-4">
            <h3 className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
              <GitBranch className="h-3.5 w-3.5 text-indigo-400" />
              Todos by Developer Branch
            </h3>
            {analysis.byAuthor.length === 0 ? (
              <p className="text-xs text-zinc-500">No developer branches found yet.</p>
            ) : (
              <div className="divide-y divide-zinc-800/70">
                {analysis.byAuthor.map((row) => (
                  <div
                    key={row.author}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <div>
                      <span className="font-medium text-zinc-200">@{row.author}</span>
                      <span className="ml-2 font-mono text-[11px] text-zinc-500">{row.branch}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-zinc-400">
                        {row.total} total · {row.pendingMerge} unmerged
                      </span>
                      {row.pendingMerge > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleMerge(row.branch)}
                          disabled={mergingBranch === row.branch}
                          className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 px-2.5 py-1 text-[11px] font-medium text-indigo-200 transition hover:bg-indigo-500/30 disabled:opacity-50"
                        >
                          <GitMerge className="h-3 w-3" />
                          {mergingBranch === row.branch ? 'Merging...' : 'Merge to main'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-zinc-800/80 bg-[#10131A]/80">
          {visibleTasks.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-zinc-500">
              {loading
                ? 'Loading tasks across main and developer branches...'
                : tasks.length === 0
                  ? 'No todos pushed yet. Chat with the AI above and approve to push to your branch.'
                  : 'No todos match your current filter.'}
            </div>
          ) : (
            <ul className="divide-y divide-zinc-800/70">
              {visibleTasks.map((task) => {
                const isExpanded = expandedId === task.id;
                return (
                  <li key={`${task.branch}-${task.id}`} className="transition hover:bg-zinc-900/40">
                    <div className="flex items-center justify-between gap-3 px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : task.id)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        )}
                        <CircleDot
                          className={`h-3.5 w-3.5 shrink-0 ${
                            task.status === 'open' ? 'text-emerald-400' : 'text-violet-400'
                          }`}
                        />
                        <span className="truncate text-sm font-medium text-zinc-200">
                          {task.title}
                        </span>
                      </button>

                      <div className="flex shrink-0 items-center gap-2.5 text-xs text-zinc-500">
                        <span
                          className={`hidden rounded-full px-2 py-0.5 font-mono text-[10px] sm:inline ${
                            task.source === 'main'
                              ? 'bg-emerald-500/10 text-emerald-300'
                              : 'bg-indigo-500/10 text-indigo-300'
                          }`}
                        >
                          {task.source === 'main' ? 'main' : task.branch}
                        </span>
                        <span className="text-zinc-400">@{task.author}</span>
                        <span className="hidden sm:inline">{formatRelativeTime(task.createdAt)}</span>
                        {task.url && !task.url.startsWith('#') && (
                          <a
                            href={task.url}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
                            title="View task file on GitHub"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-zinc-800/50 bg-[#0C0E14] px-10 py-3">
                        <div className="mb-2 text-[11px] font-mono text-zinc-500">
                          {task.branch} · {task.filename}
                        </div>
                        <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-zinc-300">
                          {task.description || 'No description provided.'}
                        </pre>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
