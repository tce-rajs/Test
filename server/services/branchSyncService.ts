import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  makeTaskFilename,
  parseTaskMarkdown,
  serializeTaskMarkdown,
  type TaskDocument,
} from '../../shared/taskDocument.js';
import type { ResolvedConfig } from '../config.js';
import { isGithubRepoValid } from '../config.js';
import type { DeveloperIdentity } from '../types.js';

export interface PushTaskResult {
  task: TaskDocument;
  commitUrl: string;
  prUrl?: string;
  mode: 'github' | 'demo';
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

export function getDeveloperBranchName(username: string): string {
  const safe = username
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-|-$/g, '');
  return `tasks/${safe || 'developer'}`;
}

function getDemoBranchesRoot(cfg: ResolvedConfig): string {
  if (process.env.DEMO_BRANCHES_DIR) {
    return process.env.DEMO_BRANCHES_DIR;
  }
  return path.join(path.dirname(cfg.demoIssuesPath), 'demo-branches');
}

function walkMarkdownFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkMarkdownFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      results.push(full);
    }
  }
  return results;
}

async function ensureGithubDeveloperBranch(params: {
  owner: string;
  repo: string;
  token: string;
  branchName: string;
  fetchFn: typeof fetch;
}): Promise<string> {
  const { owner, repo, token, branchName, fetchFn } = params;
  const repoRes = await fetchFn(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    { headers: githubHeaders(token) },
  );
  if (!repoRes.ok) {
    throw new Error(`Failed to access repository ${owner}/${repo} (${repoRes.status})`);
  }
  const repoInfo = (await repoRes.json()) as { default_branch?: string };
  const defaultBranch = repoInfo.default_branch || 'main';

  const branchRefRes = await fetchFn(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(branchName)}`,
    { headers: githubHeaders(token) },
  );
  if (branchRefRes.ok) {
    return defaultBranch;
  }

  const baseRefRes = await fetchFn(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(defaultBranch)}`,
    { headers: githubHeaders(token) },
  );
  if (!baseRefRes.ok) {
    throw new Error(`Cannot read base branch ${defaultBranch} (${baseRefRes.status})`);
  }
  const baseRef = (await baseRefRes.json()) as { object?: { sha?: string } };
  const baseSha = baseRef.object?.sha;
  if (!baseSha) {
    throw new Error(`Missing commit SHA on ${defaultBranch}`);
  }

  const createRefRes = await fetchFn(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs`,
    {
      method: 'POST',
      headers: githubHeaders(token),
      body: JSON.stringify({
        ref: `refs/heads/${branchName}`,
        sha: baseSha,
      }),
    },
  );

  // 422 means branch already exists concurrently
  if (!createRefRes.ok && createRefRes.status !== 422) {
    const errText = await createRefRes.text();
    throw new Error(`Failed to create branch ${branchName} (${createRefRes.status}): ${errText.slice(0, 180)}`);
  }

  return defaultBranch;
}

async function ensureRollingPullRequest(params: {
  owner: string;
  repo: string;
  token: string;
  branchName: string;
  defaultBranch: string;
  developer: DeveloperIdentity;
  fetchFn: typeof fetch;
}): Promise<string | undefined> {
  const { owner, repo, token, branchName, defaultBranch, developer, fetchFn } = params;
  try {
    const listRes = await fetchFn(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branchName}`)}`,
      { headers: githubHeaders(token) },
    );
    if (listRes.ok) {
      const openPrs = (await listRes.json()) as Array<{ html_url?: string }>;
      if (openPrs[0]?.html_url) {
        return openPrs[0].html_url;
      }
    }

    const createRes = await fetchFn(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls`,
      {
        method: 'POST',
        headers: githubHeaders(token),
        body: JSON.stringify({
          title: `tasks: ${developer.displayName} (@${developer.username})`,
          head: branchName,
          base: defaultBranch,
          body: `Automated rolling todo branch for **${developer.displayName}** (\`@${developer.username}\`). Merge into \`${defaultBranch}\` to consolidate team tasks.`,
        }),
      },
    );
    if (createRes.ok) {
      const created = (await createRes.json()) as { html_url?: string };
      return created.html_url;
    }
  } catch {
    // Rolling PR is convenience metadata; task commit already succeeded
  }
  return undefined;
}

export async function pushTaskToBranch(
  params: {
    title: string;
    description: string;
    developer: DeveloperIdentity;
    cfg: ResolvedConfig;
    branchOverride?: string;
  },
  fetchFn: typeof fetch = fetch,
): Promise<PushTaskResult> {
  const { title, description, developer, cfg, branchOverride } = params;
  const cleanTitle = title.trim();
  if (!cleanTitle) {
    throw new Error('Task title cannot be empty.');
  }

  const branchName = branchOverride?.trim() || getDeveloperBranchName(developer.username);
  const id = crypto.randomBytes(2).toString('hex');
  const createdAt = new Date().toISOString();
  const filename = makeTaskFilename(cleanTitle, id, createdAt);
  const relFilePath = `tasks/${developer.username}/${filename}`;
  const markdown = serializeTaskMarkdown({
    id,
    title: cleanTitle,
    author: developer.username,
    branch: branchName,
    status: 'open',
    createdAt,
    description,
  });

  const useGithub = Boolean(cfg.githubToken && isGithubRepoValid(cfg.repository));
  if (!useGithub) {
    const root = getDemoBranchesRoot(cfg);
    const branchDir = path.join(root, branchName);
    const fullPath = path.join(branchDir, relFilePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, markdown, 'utf8');

    const task: TaskDocument = {
      id,
      title: cleanTitle,
      author: developer.username,
      branch: branchName,
      status: 'open',
      createdAt,
      description: description.trim(),
      filename,
      source: 'branch',
      url: `#${branchName}/${filename}`,
    };

    return {
      task,
      commitUrl: `#${branchName}/${filename}`,
      mode: 'demo',
    };
  }

  const [owner, repo] = cfg.repository.trim().split('/');
  const defaultBranch = await ensureGithubDeveloperBranch({
    owner,
    repo,
    token: cfg.githubToken,
    branchName,
    fetchFn,
  });

  const putRes = await fetchFn(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${relFilePath.split('/').map(encodeURIComponent).join('/')}`,
    {
      method: 'PUT',
      headers: githubHeaders(cfg.githubToken),
      body: JSON.stringify({
        message: `chore(todo): ${cleanTitle}`,
        content: Buffer.from(markdown, 'utf8').toString('base64'),
        branch: branchName,
      }),
    },
  );

  if (!putRes.ok) {
    const errText = await putRes.text();
    throw new Error(`Failed to commit task to ${branchName} (${putRes.status}): ${errText.slice(0, 220)}`);
  }

  const putData = (await putRes.json()) as {
    content?: { html_url?: string };
    commit?: { html_url?: string };
  };

  const prUrl = await ensureRollingPullRequest({
    owner,
    repo,
    token: cfg.githubToken,
    branchName,
    defaultBranch,
    developer,
    fetchFn,
  });

  const task: TaskDocument = {
    id,
    title: cleanTitle,
    author: developer.username,
    branch: branchName,
    status: 'open',
    createdAt,
    description: description.trim(),
    filename,
    source: 'branch',
    url: putData.content?.html_url || putData.commit?.html_url,
  };

  return {
    task,
    commitUrl: putData.commit?.html_url || putData.content?.html_url || '',
    prUrl,
    mode: 'github',
  };
}

async function readGithubBranchTaskFiles(params: {
  owner: string;
  repo: string;
  token: string;
  branch: string;
  source: 'main' | 'branch';
  fetchFn: typeof fetch;
}): Promise<TaskDocument[]> {
  const { owner, repo, token, branch, source, fetchFn } = params;
  const treeRes = await fetchFn(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    { headers: githubHeaders(token) },
  );
  if (!treeRes.ok) return [];

  const tree = (await treeRes.json()) as {
    tree?: Array<{ path?: string; type?: string }>;
  };

  const mdPaths = (tree.tree || [])
    .filter(
      (item): item is { path: string; type: string } =>
        item.type === 'blob' &&
        Boolean(item.path) &&
        item.path!.startsWith('tasks/') &&
        item.path!.endsWith('.md'),
    )
    .map((item) => item.path)
    .slice(0, 60);

  const docs = await Promise.all(
    mdPaths.map(async (filePath) => {
      const contentRes = await fetchFn(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${filePath.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`,
        { headers: githubHeaders(token) },
      );
      if (!contentRes.ok) return null;
      const payload = (await contentRes.json()) as {
        content?: string;
        encoding?: string;
        html_url?: string;
      };
      if (!payload.content) return null;
      const raw = Buffer.from(payload.content.replace(/\n/g, ''), 'base64').toString('utf8');
      return parseTaskMarkdown(raw, {
        filename: path.basename(filePath),
        branch,
        source,
        url: payload.html_url,
      });
    }),
  );

  return docs.filter((d): d is TaskDocument => Boolean(d));
}

export async function listAllBranchTasks(
  params: { cfg: ResolvedConfig },
  fetchFn: typeof fetch = fetch,
): Promise<TaskDocument[]> {
  const { cfg } = params;
  const useGithub = Boolean(cfg.githubToken && isGithubRepoValid(cfg.repository));

  if (!useGithub) {
    const root = getDemoBranchesRoot(cfg);
    if (!fs.existsSync(root)) return [];

    const mainDir = path.join(root, 'main');
    const seen = new Map<string, TaskDocument>();

    for (const file of walkMarkdownFiles(path.join(mainDir, 'tasks'))) {
      const raw = fs.readFileSync(file, 'utf8');
      const parsed = parseTaskMarkdown(raw, {
        filename: path.basename(file),
        branch: 'main',
        source: 'main',
        url: `#main/${path.basename(file)}`,
      });
      if (parsed) seen.set(parsed.filename, parsed);
    }

    const tasksBranchDir = path.join(root, 'tasks');
    if (fs.existsSync(tasksBranchDir)) {
      for (const devFolder of fs.readdirSync(tasksBranchDir)) {
        const branchName = `tasks/${devFolder}`;
        for (const file of walkMarkdownFiles(path.join(tasksBranchDir, devFolder))) {
          const raw = fs.readFileSync(file, 'utf8');
          const parsed = parseTaskMarkdown(raw, {
            filename: path.basename(file),
            branch: branchName,
            source: 'branch',
            url: `#${branchName}/${path.basename(file)}`,
          });
          if (parsed && !seen.has(parsed.filename)) {
            seen.set(parsed.filename, parsed);
          }
        }
      }
    }

    return Array.from(seen.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  const [owner, repo] = cfg.repository.trim().split('/');
  const branchesRes = await fetchFn(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=50`,
    { headers: githubHeaders(cfg.githubToken) },
  );
  if (!branchesRes.ok) {
    throw new Error(`Failed to list repository branches (${branchesRes.status})`);
  }

  const branches = (await branchesRes.json()) as Array<{ name: string }>;
  const defaultBranch = branches.find((b) => b.name === 'main' || b.name === 'master')?.name || 'main';

  const seen = new Map<string, TaskDocument>();
  const mainDocs = await readGithubBranchTaskFiles({
    owner,
    repo,
    token: cfg.githubToken,
    branch: defaultBranch,
    source: 'main',
    fetchFn,
  });
  for (const doc of mainDocs) {
    seen.set(doc.filename, doc);
  }

  const taskBranches = branches
    .map((b) => b.name)
    .filter((name) => name.startsWith('tasks/') && name !== defaultBranch);

  const branchDocsList = await Promise.all(
    taskBranches.map((branch) =>
      readGithubBranchTaskFiles({
        owner,
        repo,
        token: cfg.githubToken,
        branch,
        source: 'branch',
        fetchFn,
      }),
    ),
  );

  for (const branchDocs of branchDocsList) {
    for (const doc of branchDocs) {
      if (!seen.has(doc.filename)) {
        seen.set(doc.filename, doc);
      }
    }
  }

  return Array.from(seen.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function mergeBranchIntoMain(
  params: { cfg: ResolvedConfig; branch: string },
  fetchFn: typeof fetch = fetch,
): Promise<{ mergedFiles: number }> {
  const { cfg, branch } = params;
  const useGithub = Boolean(cfg.githubToken && isGithubRepoValid(cfg.repository));

  if (!useGithub) {
    const root = getDemoBranchesRoot(cfg);
    const branchDir = path.join(root, branch);
    if (!fs.existsSync(branchDir)) {
      throw new Error(`Branch ${branch} does not exist.`);
    }

    let mergedFiles = 0;
    for (const srcFile of walkMarkdownFiles(branchDir)) {
      const rel = path.relative(branchDir, srcFile);
      const destFile = path.join(root, 'main', rel);
      fs.mkdirSync(path.dirname(destFile), { recursive: true });
      fs.copyFileSync(srcFile, destFile);
      mergedFiles += 1;
    }
    fs.rmSync(branchDir, { recursive: true, force: true });
    return { mergedFiles };
  }

  const [owner, repo] = cfg.repository.trim().split('/');
  const res = await fetchFn(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/merges`,
    {
      method: 'POST',
      headers: githubHeaders(cfg.githubToken),
      body: JSON.stringify({
        base: 'main',
        head: branch,
        commit_message: `chore(todo): merge ${branch} into main`,
      }),
    },
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Merge failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  return { mergedFiles: 1 };
}
