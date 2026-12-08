import fs from 'node:fs';
import path from 'node:path';
import type { ResolvedConfig } from '../config.js';
import { isGithubRepoValid } from '../config.js';
import type { DeveloperIdentity, TaskIssue } from '../types.js';

interface GithubIssuePayload {
  id: number;
  number: number;
  title: string;
  body?: string | null;
  state: 'open' | 'closed';
  html_url: string;
  created_at: string;
  updated_at: string;
  pull_request?: unknown;
  user?: {
    login: string;
    avatar_url?: string;
  };
  assignee?: {
    login: string;
    avatar_url?: string;
  } | null;
  labels?: Array<{ name?: string; color?: string }>;
}

const ATTRIBUTION_REGEX = /\n*---\n\*Documented by \*\*(.+?)\*\* \(`@([^`]+)`\) via TaskSnap\*\s*$/;

function appendAttribution(description: string, developer: DeveloperIdentity): string {
  const cleanBody = description.trim();
  const attribution = `---\n*Documented by **${developer.displayName}** (\`@${developer.username}\`) via TaskSnap*`;
  return cleanBody ? `${cleanBody}\n\n${attribution}` : attribution;
}

function parseAttribution(body: string | null | undefined, fallbackUser?: { login: string; avatar_url?: string }) {
  const raw = body || '';
  const match = raw.match(ATTRIBUTION_REGEX);
  if (match) {
    return {
      description: raw.replace(ATTRIBUTION_REGEX, '').trim(),
      author: {
        username: match[2],
        displayName: match[1],
        avatarUrl: fallbackUser?.login === match[2] ? fallbackUser.avatar_url : undefined,
      },
    };
  }
  return {
    description: raw.trim(),
    author: {
      username: fallbackUser?.login || 'unknown',
      displayName: fallbackUser?.login || 'Unknown',
      avatarUrl: fallbackUser?.avatar_url,
    },
  };
}

function mapGithubIssue(issue: GithubIssuePayload): TaskIssue {
  const parsed = parseAttribution(issue.body, issue.user);
  return {
    id: issue.id,
    number: issue.number,
    title: issue.title,
    description: parsed.description,
    state: issue.state,
    url: issue.html_url,
    createdAt: issue.created_at,
    updatedAt: issue.updated_at,
    author: parsed.author,
    labels: (issue.labels || [])
      .filter((l): l is { name: string; color?: string } => Boolean(l.name))
      .map((l) => ({ name: l.name, color: l.color || '6366f1' })),
    mode: 'github',
  };
}

function readDemoIssues(filePath: string): TaskIssue[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TaskIssue[]) : [];
  } catch {
    return [];
  }
}

function writeDemoIssues(filePath: string, issues: TaskIssue[]): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(issues, null, 2), 'utf8');
}

function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'TaskSnap-App',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

export async function createCentralizedIssue(
  params: {
    title: string;
    description: string;
    developer: DeveloperIdentity;
    cfg: ResolvedConfig;
  },
  fetchFn: typeof fetch = fetch,
): Promise<TaskIssue> {
  const { title, description, developer, cfg } = params;
  const trimmedTitle = title.trim();
  if (!trimmedTitle) {
    throw new Error('Task title is required before creating an issue.');
  }

  const useGithub = Boolean(cfg.githubToken && isGithubRepoValid(cfg.repository));
  if (!useGithub) {
    const issues = readDemoIssues(cfg.demoIssuesPath);
    const nextNumber = issues.reduce((max, item) => Math.max(max, item.number), 0) + 1;
    const now = new Date().toISOString();
    const issue: TaskIssue = {
      id: `demo-${nextNumber}`,
      number: nextNumber,
      title: trimmedTitle,
      description: description.trim(),
      state: 'open',
      url: `#demo-issue-${nextNumber}`,
      createdAt: now,
      updatedAt: now,
      author: {
        username: developer.username,
        displayName: developer.displayName,
        avatarUrl: developer.avatarUrl,
      },
      labels: [],
      mode: 'demo',
    };
    writeDemoIssues(cfg.demoIssuesPath, [issue, ...issues]);
    return issue;
  }

  const [owner, repo] = cfg.repository.trim().split('/');
  const endpoint = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`;
  const bodyWithAttribution = appendAttribution(description, developer);

  const payload: { title: string; body: string; assignees?: string[] } = {
    title: trimmedTitle,
    body: bodyWithAttribution,
  };
  if (developer.source === 'github' && developer.username) {
    payload.assignees = [developer.username];
  }

  let res = await fetchFn(endpoint, {
    method: 'POST',
    headers: githubHeaders(cfg.githubToken),
    body: JSON.stringify(payload),
  });

  // Retry without assignees if repository does not grant assignee permission to the author
  if (res.status === 422 && payload.assignees) {
    res = await fetchFn(endpoint, {
      method: 'POST',
      headers: githubHeaders(cfg.githubToken),
      body: JSON.stringify({ title: payload.title, body: payload.body }),
    });
  }

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub Issue creation failed (${res.status}): ${errText.slice(0, 240)}`);
  }

  const created = (await res.json()) as GithubIssuePayload;
  return mapGithubIssue(created);
}

export async function listCentralizedIssues(
  params: {
    cfg: ResolvedConfig;
    state?: 'open' | 'closed' | 'all';
    limit?: number;
  },
  fetchFn: typeof fetch = fetch,
): Promise<TaskIssue[]> {
  const { cfg, state = 'open', limit = 30 } = params;
  const useGithub = Boolean(cfg.githubToken && isGithubRepoValid(cfg.repository));

  if (!useGithub) {
    const issues = readDemoIssues(cfg.demoIssuesPath);
    const filtered = state === 'all' ? issues : issues.filter((i) => i.state === state);
    return filtered.slice(0, limit);
  }

  const [owner, repo] = cfg.repository.trim().split('/');
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=${encodeURIComponent(state)}&per_page=${limit}&sort=updated&direction=desc`;

  const res = await fetchFn(url, {
    headers: githubHeaders(cfg.githubToken),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to fetch GitHub issues (${res.status}): ${errText.slice(0, 240)}`);
  }

  const items = (await res.json()) as GithubIssuePayload[];
  return items.filter((item) => !item.pull_request).map(mapGithubIssue);
}
