import { execSync } from 'node:child_process';
import type { TaskContext } from '../../shared/localRefiner.js';

function runCommandSafe(cmd: string, cwd?: string): string {
  try {
    return execSync(cmd, {
      cwd: cwd || process.cwd(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1500,
    }).trim();
  } catch {
    return '';
  }
}

export function parseGithubRepoFromRemote(remoteUrl: string): string {
  const trimmed = remoteUrl.trim();
  if (!trimmed) return '';

  // HTTPS: https://github.com/owner/repo.git
  const httpsMatch = trimmed.match(/github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?$/i);
  if (httpsMatch) {
    return `${httpsMatch[1]}/${httpsMatch[2]}`;
  }
  return '';
}

let cachedGhToken: string | null = null;
let cachedGhChecked = false;

export function detectGhCliToken(): string {
  if (cachedGhChecked) return cachedGhToken || '';
  cachedGhChecked = true;
  const token = runCommandSafe('gh auth token');
  cachedGhToken = token || null;
  return token;
}

export function resetGitContextCache(): void {
  cachedGhChecked = false;
  cachedGhToken = null;
}

export function detectWorkspaceGitContext(cwd?: string): TaskContext & { detectedRepo?: string } {
  const insideRepo = runCommandSafe('git rev-parse --is-inside-work-tree', cwd);
  if (insideRepo !== 'true') {
    return {};
  }

  const branch = runCommandSafe('git rev-parse --abbrev-ref HEAD', cwd);
  const statusRaw = runCommandSafe('git status --short', cwd);
  const files = statusRaw
    ? statusRaw
        .split(/\r?\n/)
        .map((line) => line.slice(3).trim())
        .filter(Boolean)
        .slice(0, 5)
    : [];

  const remoteUrl = runCommandSafe('git remote get-url origin', cwd);
  const detectedRepo = parseGithubRepoFromRemote(remoteUrl);

  return {
    branch: branch || undefined,
    files: files.length > 0 ? files : undefined,
    detectedRepo: detectedRepo || undefined,
  };
}

export function readLastCommitNote(cwd?: string): string {
  const subject = runCommandSafe('git log -1 --pretty=%s', cwd);
  if (!subject) return '';
  const body = runCommandSafe('git log -1 --pretty=%b', cwd);
  const stat = runCommandSafe('git diff-tree --no-commit-id --name-only -r HEAD', cwd);
  const parts = [subject];
  if (body) parts.push(body);
  if (stat) {
    const files = stat.split(/\r?\n/).filter(Boolean).slice(0, 6);
    if (files.length > 0) parts.push(`Changed files: ${files.join(', ')}`);
  }
  return parts.join('\n');
}
