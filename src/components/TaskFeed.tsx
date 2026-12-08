import { useState } from 'react';
import { ExternalLink, RefreshCw, Search, ChevronDown, ChevronRight, CircleDot } from 'lucide-react';
import type { DeveloperIdentity, TaskIssue } from '../types';

interface TaskFeedProps {
  issues: TaskIssue[];
  developer: DeveloperIdentity | null;
  issueState: 'open' | 'closed' | 'all';
  onChangeIssueState: (state: 'open' | 'closed' | 'all') => void;
  loading: boolean;
  error: string;
  onRefresh: () => void;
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
  issues,
  developer,
  issueState,
  onChangeIssueState,
  loading,
  error,
  onRefresh,
}: TaskFeedProps) {
  const [filter, setFilter] = useState<'all' | 'mine'>('all');
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | number | null>(null);

  const normalizedQuery = query.trim().toLowerCase();
  const visibleIssues = issues.filter((issue) => {
    if (filter === 'mine' && developer) {
      if (issue.author.username.toLowerCase() !== developer.username.toLowerCase()) {
        return false;
      }
    }
    if (!normalizedQuery) return true;
    return (
      issue.title.toLowerCase().includes(normalizedQuery) ||
      issue.description.toLowerCase().includes(normalizedQuery) ||
      issue.author.username.toLowerCase().includes(normalizedQuery) ||
      String(issue.number).includes(normalizedQuery)
    );
  });

  return (
    <section aria-label="Centralized Team Tasks" className="mt-10">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Team Repository Tasks
          </h2>
          <span className="rounded-full bg-zinc-800/90 px-2 py-0.5 text-[11px] font-medium text-zinc-400">
            {visibleIssues.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-zinc-800 bg-[#11141B] p-0.5 text-xs">
            {(['open', 'closed', 'all'] as const).map((stateOpt) => (
              <button
                key={stateOpt}
                type="button"
                onClick={() => onChangeIssueState(stateOpt)}
                className={`rounded-md px-2 py-1 capitalize transition ${
                  issueState === stateOpt
                    ? 'bg-zinc-800 text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {stateOpt}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-zinc-800 bg-[#11141B] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`rounded-md px-2.5 py-1 transition ${
                filter === 'all'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Team
            </button>
            <button
              type="button"
              onClick={() => setFilter('mine')}
              className={`rounded-md px-2.5 py-1 transition ${
                filter === 'mine'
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
              placeholder="Filter tasks..."
              className="w-36 rounded-lg border border-zinc-800 bg-[#11141B] py-1 pl-8 pr-2.5 text-xs text-zinc-200 placeholder-zinc-500 focus:w-48 focus:border-zinc-600 focus:outline-none transition-all"
            />
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="Refresh team tasks"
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

      <div className="overflow-hidden rounded-xl border border-zinc-800/80 bg-[#10131A]/80">
        {visibleIssues.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-zinc-500">
            {loading
              ? 'Loading centralized tasks...'
              : issues.length === 0
                ? 'No tasks logged yet. Describe your first task above to create an issue.'
                : 'No tasks match your current filter.'}
          </div>
        ) : (
          <ul className="divide-y divide-zinc-800/70">
            {visibleIssues.map((issue) => {
              const isExpanded = expandedId === issue.id;
              return (
                <li key={issue.id} className="transition hover:bg-zinc-900/40">
                  <div className="flex items-center justify-between gap-3 px-4 py-3">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : issue.id)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                      )}
                      <CircleDot
                        className={`h-3.5 w-3.5 shrink-0 ${
                          issue.state === 'open' ? 'text-emerald-400' : 'text-violet-400'
                        }`}
                      />
                      <span className="shrink-0 font-mono text-xs text-zinc-500">
                        #{issue.number}
                      </span>
                      <span className="truncate text-sm font-medium text-zinc-200">
                        {issue.title}
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center gap-3 text-xs text-zinc-500">
                      <span className="hidden sm:inline text-zinc-400">
                        @{issue.author.username}
                      </span>
                      <span>{formatRelativeTime(issue.createdAt)}</span>
                      {issue.mode === 'github' && (
                        <a
                          href={issue.url}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
                          title="Open in GitHub"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-zinc-800/50 bg-[#0C0E14] px-10 py-3">
                      <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-zinc-300">
                        {issue.description || 'No description provided.'}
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
