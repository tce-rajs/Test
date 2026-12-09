import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  appendTodoToDeveloperMarkdown,
  getDeveloperTodoFilePath,
  mergeDeveloperTodoMarkdown,
  parseDeveloperTodoMarkdown,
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

function authorFromFilePath(filePath: string): string {
  return path.basename(filePath, '.md');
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

  if (!createRefRes.ok && createRefRes.status !== 422) {
    const errText = await createRefRes.text();
    throw new Error(
      `Failed to create branch ${branchName} (${createRefRes.status}): ${errText.slice(0, 180)}`,
    );
  }

  return defaultBranch;
}

async function readGithubFileWithSha(params: {
  owner: string;
  repo: string;
  token: string;
  filePath: string;
  ref: string;
  fetchFn: typeof fetch;
}): Promise<{ content: string; sha: string; htmlUrl?: string } | null> {
  const { owner, repo, token, filePath, ref, fetchFn } = params;
  const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
  const res = await fetchFn(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
    { headers: githubHeaders(token) },
  );
  if (!res.ok) return null;

  const payload = (await res.json()) as {
    content?: string;
    sha?: string;
    html_url?: string;
  };
  if (!payload.content || !payload.sha) return null;

  return {
    content: Buffer.from(payload.content.replace(/\n/g, ''), 'base64').toString('utf8'),
    sha: payload.sha,
    htmlUrl: payload.html_url,
  };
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
          body: `Updates \`${getDeveloperTodoFilePath(developer.username)}\` with team todos from **${developer.displayName}** (\`@${developer.username}\`).`,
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
  const relFilePath = getDeveloperTodoFilePath(developer.username);
  const id = crypto.randomBytes(2).toString('hex');
  const createdAt = new Date().toISOString();

  const useGithub = Boolean(cfg.githubToken && isGithubRepoValid(cfg.repository));
  if (!useGithub) {
    const root = getDemoBranchesRoot(cfg);
    const branchFile = path.join(root, branchName, relFilePath);
    const mainFile = path.join(root, 'main', relFilePath);

    let existingContent: string | null = null;
    if (fs.existsSync(branchFile)) {
      existingContent = fs.readFileSync(branchFile, 'utf8');
    } else if (fs.existsSync(mainFile)) {
      existingContent = fs.readFileSync(mainFile, 'utf8');
    }

    const updatedMarkdown = appendTodoToDeveloperMarkdown(existingContent, developer.username, {
      id,
      title: cleanTitle,
      status: 'open',
      createdAt,
      description,
    });

    fs.mkdirSync(path.dirname(branchFile), { recursive: true });
    fs.writeFileSync(branchFile, updatedMarkdown, 'utf8');

    const task: TaskDocument = {
      id,
      title: cleanTitle,
      author: developer.username,
      branch: branchName,
      status: 'open',
      createdAt,
      description: description.trim(),
      filename: relFilePath,
      source: 'branch',
      url: `#${branchName}/${relFilePath}`,
    };

    return {
      task,
      commitUrl: `#${branchName}/${relFilePath}`,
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

  const existingFile = await readGithubFileWithSha({
    owner,
    repo,
    token: cfg.githubToken,
    filePath: relFilePath,
    ref: branchName,
    fetchFn,
  });

  const updatedMarkdown = appendTodoToDeveloperMarkdown(
    existingFile?.content ?? null,
    developer.username,
    {
      id,
      title: cleanTitle,
      status: 'open',
      createdAt,
      description,
    },
  );

  const encodedPath = relFilePath.split('/').map(encodeURIComponent).join('/');
  const putRes = await fetchFn(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`,
    {
      method: 'PUT',
      headers: githubHeaders(cfg.githubToken),
      body: JSON.stringify({
        message: `chore(todo): ${cleanTitle}`,
        content: Buffer.from(updatedMarkdown, 'utf8').toString('base64'),
        branch: branchName,
        ...(existingFile?.sha ? { sha: existingFile.sha } : {}),
      }),
    },
  );

  if (!putRes.ok) {
    const errText = await putRes.text();
    throw new Error(
      `Failed to commit todo to ${branchName} (${putRes.status}): ${errText.slice(0, 220)}`,
    );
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
    filename: relFilePath,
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
    .slice(0, 50);

  const fileDocs = await Promise.all(
    mdPaths.map(async (filePath) => {
      const file = await readGithubFileWithSha({
        owner,
        repo,
        token,
        filePath,
        ref: branch,
        fetchFn,
      });
      if (!file) return [];
      const author = authorFromFilePath(filePath);
      return parseDeveloperTodoMarkdown(file.content, {
        author,
        filename: filePath,
        branch,
        source,
        url: file.htmlUrl,
      });
    }),
  );

  return fileDocs.flat();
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
      const author = authorFromFilePath(file);
      const rel = `tasks/${path.basename(file)}`;
      const parsed = parseDeveloperTodoMarkdown(raw, {
        author,
        filename: rel,
        branch: 'main',
        source: 'main',
        url: `#main/${rel}`,
      });
      for (const doc of parsed) seen.set(doc.id, doc);
    }

    const tasksBranchDir = path.join(root, 'tasks');
    if (fs.existsSync(tasksBranchDir)) {
      for (const devFolder of fs.readdirSync(tasksBranchDir)) {
        const branchName = `tasks/${devFolder}`;
        for (const file of walkMarkdownFiles(path.join(tasksBranchDir, devFolder))) {
          const raw = fs.readFileSync(file, 'utf8');
          const author = authorFromFilePath(file);
          const rel = `tasks/${path.basename(file)}`;
          const parsed = parseDeveloperTodoMarkdown(raw, {
            author,
            filename: rel,
            branch: branchName,
            source: 'branch',
            url: `#${branchName}/${rel}`,
          });
          for (const doc of parsed) {
            if (!seen.has(doc.id)) seen.set(doc.id, doc);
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
  const defaultBranch =
    branches.find((b) => b.name === 'main' || b.name === 'master')?.name || 'main';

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
    seen.set(doc.id, doc);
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
      if (!seen.has(doc.id)) {
        seen.set(doc.id, doc);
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
      const branchContent = fs.readFileSync(srcFile, 'utf8');
      const existingMainContent = fs.existsSync(destFile)
        ? fs.readFileSync(destFile, 'utf8')
        : null;
      const author = authorFromFilePath(srcFile);
      const mergedMarkdown = mergeDeveloperTodoMarkdown(
        existingMainContent,
        branchContent,
        author,
      );

      fs.mkdirSync(path.dirname(destFile), { recursive: true });
      fs.writeFileSync(destFile, mergedMarkdown, 'utf8');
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
