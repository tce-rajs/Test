import { execSync } from 'node:child_process';
import path from 'node:path';
import * as vscode from 'vscode';
import type { TaskContext } from '../../shared/localRefiner';

export interface IdeTaskContext extends TaskContext {
  workspaceRoot?: string;
  detectedRepo?: string;
  selectedText?: string;
}

function runGit(cmd: string, cwd: string): string {
  try {
    return execSync(cmd, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1200,
    }).trim();
  } catch {
    return '';
  }
}

function parseRepoFromRemote(remoteUrl: string): string {
  const match = remoteUrl.match(/github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?$/i);
  return match ? `${match[1]}/${match[2]}` : '';
}

export function gatherIdeContext(): IdeTaskContext {
  const folder = vscode.workspace.workspaceFolders?.[0];
  const workspaceRoot = folder?.uri.fsPath;
  const ctx: IdeTaskContext = { workspaceRoot };

  const editor = vscode.window.activeTextEditor;
  if (editor) {
    const filePath = workspaceRoot
      ? path.relative(workspaceRoot, editor.document.uri.fsPath).replace(/\\/g, '/')
      : path.basename(editor.document.uri.fsPath);
    const sel = editor.selection;
    const startLine = sel.start.line + 1;
    const endLine = sel.end.line + 1;
    ctx.selectionLocation =
      startLine === endLine ? `${filePath}:${startLine}` : `${filePath}:${startLine}-${endLine}`;

    const selected = editor.document.getText(sel).trim();
    if (selected) {
      ctx.selectedText = selected;
      ctx.selectedCode = selected;
    }
  }

  if (workspaceRoot) {
    const isRepo = runGit('git rev-parse --is-inside-work-tree', workspaceRoot);
    if (isRepo === 'true') {
      const branch = runGit('git rev-parse --abbrev-ref HEAD', workspaceRoot);
      if (branch) ctx.branch = branch;

      const status = runGit('git status --short', workspaceRoot);
      if (status) {
        ctx.files = status
          .split(/\r?\n/)
          .map((l) => l.slice(3).trim())
          .filter(Boolean)
          .slice(0, 5);
      }

      const remote = runGit('git remote get-url origin', workspaceRoot);
      const repo = parseRepoFromRemote(remote);
      if (repo) ctx.detectedRepo = repo;
    }
  }

  return ctx;
}
