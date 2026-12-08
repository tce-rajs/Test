import { execSync } from 'node:child_process';
import os from 'node:os';
import * as vscode from 'vscode';

export interface VsCodeDeveloper {
  username: string;
  displayName: string;
  token?: string;
  source: 'github-oauth' | 'git' | 'system';
}

function readGitUser(cwd?: string): string {
  try {
    return execSync('git config user.name', {
      cwd: cwd || os.homedir(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1200,
    }).trim();
  } catch {
    return '';
  }
}

export async function resolveVsCodeDeveloper(
  interactiveAuth: boolean,
  cwd?: string,
): Promise<VsCodeDeveloper> {
  try {
    const session = await vscode.authentication.getSession('github', ['repo'], {
      createIfNone: interactiveAuth,
      silent: !interactiveAuth,
    });

    if (session) {
      const label = session.account.label || 'github-user';
      return {
        username: label,
        displayName: label,
        token: session.accessToken,
        source: 'github-oauth',
      };
    }
  } catch {
    // Fall back gracefully to git/system identity
  }

  const gitName = readGitUser(cwd);
  if (gitName) {
    const username =
      gitName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-|-$/g, '') || 'developer';
    return {
      username,
      displayName: gitName,
      source: 'git',
    };
  }

  const osUser = os.userInfo().username || 'developer';
  return {
    username: osUser,
    displayName: osUser,
    source: 'system',
  };
}
