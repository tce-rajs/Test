import { execSync } from 'node:child_process';
import os from 'node:os';
import type { DeveloperIdentity } from '../types.js';

interface CachedIdentity {
  identity: DeveloperIdentity;
  expiresAt: number;
}

const githubIdentityCache = new Map<string, CachedIdentity>();
let cachedLocalIdentity: DeveloperIdentity | null = null;
const CACHE_TTL_MS = 5 * 60 * 1000;

function readGitConfig(key: string): string {
  try {
    return execSync(`git config ${key}`, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1500,
    }).trim();
  } catch {
    return '';
  }
}

export function detectLocalDeveloper(): DeveloperIdentity {
  if (cachedLocalIdentity) {
    return cachedLocalIdentity;
  }

  const gitName = readGitConfig('user.name');
  const gitEmail = readGitConfig('user.email');
  const osUser = os.userInfo().username || 'developer';

  if (gitName) {
    const handle = gitName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-|-$/g, '') || osUser;
    cachedLocalIdentity = {
      username: handle,
      displayName: gitName,
      email: gitEmail || undefined,
      source: 'git',
    };
    return cachedLocalIdentity;
  }

  cachedLocalIdentity = {
    username: osUser,
    displayName: osUser,
    email: gitEmail || undefined,
    source: 'system',
  };
  return cachedLocalIdentity;
}

export async function resolveDeveloperIdentity(
  githubToken?: string,
  fetchFn: typeof fetch = fetch,
): Promise<DeveloperIdentity> {
  const token = githubToken?.trim();
  if (!token) {
    return detectLocalDeveloper();
  }

  const cached = githubIdentityCache.get(token);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.identity;
  }

  try {
    const res = await fetchFn('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'TaskSnap-App',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });

    if (res.ok) {
      const user = (await res.json()) as {
        login: string;
        name?: string | null;
        email?: string | null;
        avatar_url?: string;
      };
      const identity: DeveloperIdentity = {
        username: user.login,
        displayName: user.name?.trim() || user.login,
        email: user.email || undefined,
        avatarUrl: user.avatar_url,
        source: 'github',
      };
      githubIdentityCache.set(token, {
        identity,
        expiresAt: Date.now() + CACHE_TTL_MS,
      });
      return identity;
    }
  } catch {
    // Fall back silently to local git/system identity so workflow stays frictionless
  }

  return detectLocalDeveloper();
}

export function clearIdentityCache(): void {
  githubIdentityCache.clear();
  cachedLocalIdentity = null;
}
