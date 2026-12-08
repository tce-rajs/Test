import type { VsCodeDeveloper } from './auth';

export interface ExtensionIssue {
  number: number;
  title: string;
  url: string;
  state: 'open' | 'closed';
  author: string;
}

function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'TaskSnap-VSCode',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

export function isValidRepo(repo: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.trim());
}

export async function listRepoOpenIssues(
  repo: string,
  token?: string,
): Promise<ExtensionIssue[]> {
  if (!token || !isValidRepo(repo)) return [];

  const [owner, name] = repo.trim().split('/');
  const res = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues?state=open&per_page=25&sort=updated`,
    { headers: githubHeaders(token) },
  );
  if (!res.ok) return [];

  const items = (await res.json()) as Array<{
    number: number;
    title: string;
    html_url: string;
    state: 'open' | 'closed';
    pull_request?: unknown;
    user?: { login: string };
  }>;

  return items
    .filter((i) => !i.pull_request)
    .map((i) => ({
      number: i.number,
      title: i.title,
      url: i.html_url,
      state: i.state,
      author: i.user?.login || 'unknown',
    }));
}

export async function createGithubIssueFromIde(params: {
  repo: string;
  token: string;
  title: string;
  description: string;
  developer: VsCodeDeveloper;
}): Promise<ExtensionIssue> {
  const { repo, token, title, description, developer } = params;
  const [owner, name] = repo.trim().split('/');
  const endpoint = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues`;

  const body = `${description.trim()}\n\n---\n*Documented by **${developer.displayName}** (\`@${developer.username}\`) via TaskSnap VS Code*`;

  const payload: { title: string; body: string; assignees?: string[] } = {
    title: title.trim(),
    body,
  };
  if (developer.source === 'github-oauth' && developer.username) {
    payload.assignees = [developer.username];
  }

  let res = await fetch(endpoint, {
    method: 'POST',
    headers: githubHeaders(token),
    body: JSON.stringify(payload),
  });

  if (res.status === 422 && payload.assignees) {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: githubHeaders(token),
      body: JSON.stringify({ title: payload.title, body: payload.body }),
    });
  }

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub API error (${res.status}): ${errText.slice(0, 200)}`);
  }

  const created = (await res.json()) as {
    number: number;
    title: string;
    html_url: string;
    state: 'open' | 'closed';
  };

  return {
    number: created.number,
    title: created.title,
    url: created.html_url,
    state: created.state,
    author: developer.username,
  };
}
