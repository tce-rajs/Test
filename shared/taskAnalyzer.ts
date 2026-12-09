import type { TaskDocument } from './taskDocument.js';

export interface DuplicateCluster {
  id: string;
  score: number;
  tasks: Array<{
    id: string;
    title: string;
    author: string;
    branch: string;
    source: 'main' | 'branch';
    status: 'open' | 'closed';
  }>;
}

export interface TeamAnalysisReport {
  totalTasks: number;
  openTasks: number;
  closedTasks: number;
  mergedCount: number;
  unmergedBranchCount: number;
  byAuthor: Array<{
    author: string;
    branch: string;
    total: number;
    open: number;
    pendingMerge: number;
  }>;
  duplicateClusters: DuplicateCluster[];
}

const ANALYSIS_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'when',
  'from',
  'into',
  'that',
  'this',
  'fix',
  'add',
  'implement',
  'update',
  'make',
  'improve',
  'unable',
  'issue',
  'bug',
  'task',
  'page',
  'user',
  'properly',
]);

function extractFeatureTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9/_-]+/)
      .filter((t) => t.length >= 3 && !ANALYSIS_STOP_WORDS.has(t)),
  );
}

export function computeTaskSimilarity(a: TaskDocument, b: TaskDocument): number {
  const tokensA = extractFeatureTokens(`${a.title} ${a.description.slice(0, 180)}`);
  const tokensB = extractFeatureTokens(`${b.title} ${b.description.slice(0, 180)}`);
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let overlap = 0;
  for (const tok of tokensA) {
    if (tokensB.has(tok)) overlap += 1;
  }

  const titleTokensA = extractFeatureTokens(a.title);
  const titleTokensB = extractFeatureTokens(b.title);
  let titleOverlap = 0;
  for (const tok of titleTokensA) {
    if (titleTokensB.has(tok)) titleOverlap += 1;
  }

  if (overlap < 2 && titleOverlap < 2) return 0;
  const union = new Set([...tokensA, ...tokensB]).size;
  const titleUnion = new Set([...titleTokensA, ...titleTokensB]).size;
  const bodyScore = union > 0 ? overlap / union : 0;
  const titleScore = titleUnion > 0 ? titleOverlap / titleUnion : 0;

  return Number(Math.max(titleScore, (titleScore * 0.65 + bodyScore * 0.35)).toFixed(2));
}

export function analyzeTeamTasks(tasks: TaskDocument[]): TeamAnalysisReport {
  const byAuthorMap = new Map<
    string,
    { author: string; branch: string; total: number; open: number; pendingMerge: number }
  >();

  let openTasks = 0;
  let closedTasks = 0;
  let mergedCount = 0;
  let unmergedBranchCount = 0;

  for (const task of tasks) {
    if (task.status === 'open') openTasks += 1;
    else closedTasks += 1;

    if (task.source === 'main') mergedCount += 1;
    else unmergedBranchCount += 1;

    const existing = byAuthorMap.get(task.author) || {
      author: task.author,
      branch: `tasks/${task.author}`,
      total: 0,
      open: 0,
      pendingMerge: 0,
    };
    existing.total += 1;
    if (task.status === 'open') existing.open += 1;
    if (task.source === 'branch') existing.pendingMerge += 1;
    byAuthorMap.set(task.author, existing);
  }

  // Group overlapping tasks across developers/branches into duplicate clusters
  const visited = new Set<string>();
  const duplicateClusters: DuplicateCluster[] = [];

  for (let i = 0; i < tasks.length; i += 1) {
    const anchor = tasks[i];
    if (visited.has(anchor.id)) continue;

    const clusterMembers: TaskDocument[] = [anchor];
    let bestScore = 0;

    for (let j = i + 1; j < tasks.length; j += 1) {
      const candidate = tasks[j];
      if (visited.has(candidate.id)) continue;
      const score = computeTaskSimilarity(anchor, candidate);
      if (score >= 0.35) {
        clusterMembers.push(candidate);
        bestScore = Math.max(bestScore, score);
      }
    }

    if (clusterMembers.length > 1) {
      for (const m of clusterMembers) visited.add(m.id);
      duplicateClusters.push({
        id: `dup-${anchor.id}`,
        score: bestScore,
        tasks: clusterMembers.map((m) => ({
          id: m.id,
          title: m.title,
          author: m.author,
          branch: m.branch,
          source: m.source,
          status: m.status,
        })),
      });
    }
  }

  return {
    totalTasks: tasks.length,
    openTasks,
    closedTasks,
    mergedCount,
    unmergedBranchCount,
    byAuthor: Array.from(byAuthorMap.values()).sort((a, b) => b.total - a.total),
    duplicateClusters,
  };
}
