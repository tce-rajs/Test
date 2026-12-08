#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { getAppSettings, getConfig } from '../server/config.js';
import { refineTaskInput } from '../server/services/aiRefiner.js';
import {
  detectWorkspaceGitContext,
  readLastCommitNote,
} from '../server/services/gitContextService.js';
import {
  createCentralizedIssue,
  listCentralizedIssues,
} from '../server/services/githubService.js';
import { resolveDeveloperIdentity } from '../server/services/identityService.js';
import { findSimilarIssues } from '../shared/localRefiner.js';

export interface CliIO {
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  fetchFn?: typeof fetch;
  cwd?: string;
}

function isInteractive(stream: NodeJS.ReadableStream): boolean {
  return Boolean((stream as NodeJS.ReadStream).isTTY);
}

async function readStreamAll(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseArgs(argv: string[]) {
  let lastCommit = false;
  let noContext = false;
  let listMode = false;
  let listState: 'open' | 'closed' | 'all' = 'open';
  let repoOverride = '';
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--last-commit' || arg === '-l') {
      lastCommit = true;
    } else if (arg === '--no-context') {
      noContext = true;
    } else if (arg === '--all') {
      listState = 'all';
    } else if (arg === '--closed') {
      listState = 'closed';
    } else if (arg === '--repo' && argv[i + 1]) {
      repoOverride = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--repo=')) {
      repoOverride = arg.slice('--repo='.length);
    } else if (!arg.startsWith('-')) {
      positional.push(arg);
    }
  }

  if (positional[0] === 'list' || positional[0] === 'ls') {
    listMode = true;
    positional.shift();
  }

  return {
    lastCommit,
    noContext,
    listMode,
    listState,
    repoOverride,
    rawArgText: positional.join(' ').trim(),
  };
}

function editInExternalEditor(title: string, description: string): { title: string; description: string } | null {
  const editor = process.env.VISUAL || process.env.EDITOR;
  if (!editor) return null;

  const tmpFile = path.join(os.tmpdir(), `tasksnap-edit-${Date.now()}.md`);
  const content = `# Title (first line)\n${title}\n\n# Description\n${description}\n`;
  fs.writeFileSync(tmpFile, content, 'utf8');

  try {
    const [cmd, ...args] = editor.split(/\s+/);
    const res = spawnSync(cmd, [...args, tmpFile], { stdio: 'inherit' });
    if (res.status !== 0) return null;

    const updated = fs.readFileSync(tmpFile, 'utf8');
    const lines = updated.split(/\r?\n/);
    const titleIdx = lines.findIndex((l) => l.trim().startsWith('# Title'));
    const descIdx = lines.findIndex((l) => l.trim().startsWith('# Description'));
    if (titleIdx === -1 || descIdx === -1) return null;

    const nextTitle = lines
      .slice(titleIdx + 1, descIdx)
      .map((l) => l.trim())
      .find(Boolean);
    const nextDesc = lines.slice(descIdx + 1).join('\n').trim();
    if (!nextTitle) return null;

    return { title: nextTitle, description: nextDesc };
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
}

export async function runCli(argv: string[], io: CliIO = {}): Promise<number> {
  const input = io.input ?? process.stdin;
  const output = io.output ?? process.stdout;
  const fetchFn = io.fetchFn ?? fetch;
  const cwd = io.cwd ?? process.cwd();

  const write = (msg: string) => output.write(`${msg}\n`);

  if (argv.includes('--help') || argv.includes('-h')) {
    write(
      [
        'TaskSnap CLI — Document tasks right from your terminal or IDE',
        '',
        'Usage:',
        '  tasksnap "rough task description"',
        '  tasksnap list [--all|--closed]   Review centralized team todos',
        '  tasksnap --last-commit           Turn last git commit into a task doc',
        '  tasksnap --repo owner/repo ...   Override centralized repository',
        '  tasksnap                         Interactive prompt',
        '  npm test 2>&1 | tasksnap         Turn piped error/log into a task doc',
      ].join('\n'),
    );
    return 0;
  }

  const parsedArgs = parseArgs(argv);
  const cfg = getConfig(
    parsedArgs.repoOverride ? { repository: parsedArgs.repoOverride } : undefined,
  );
  const settings = getAppSettings(cfg);
  const developer = await resolveDeveloperIdentity(cfg.githubToken, fetchFn);

  if (parsedArgs.listMode) {
    const issues = await listCentralizedIssues(
      { cfg, state: parsedArgs.listState, limit: 30 },
      fetchFn,
    );
    write(`TaskSnap (${settings.repository}) — ${issues.length} ${parsedArgs.listState} task(s):`);
    for (const issue of issues) {
      write(`  #${issue.number} [${issue.state}] ${issue.title} (@${issue.author.username})`);
    }
    return 0;
  }

  const gitCtx = parsedArgs.noContext ? {} : detectWorkspaceGitContext(cwd);

  let rawInput = parsedArgs.rawArgText;
  const rl = readline.createInterface({ input, output });

  try {
    if (!rawInput && parsedArgs.lastCommit) {
      rawInput = readLastCommitNote(cwd);
      if (!rawInput) {
        write('No recent git commit found in this directory.');
        return 1;
      }
    }

    if (!rawInput) {
      if (!isInteractive(input)) {
        rawInput = (await readStreamAll(input)).trim();
      } else {
        rawInput = (await rl.question('Rough task note: ')).trim();
      }
    }

    if (!rawInput) {
      write('No task note provided. Cancelled.');
      return 1;
    }

    const refined = await refineTaskInput(rawInput, developer, cfg, fetchFn, {
      branch: gitCtx.branch,
      files: gitCtx.files,
    });
    let title = refined.title;
    let description = refined.description;

    let similar: ReturnType<typeof findSimilarIssues> = [];
    try {
      const openIssues = await listCentralizedIssues({ cfg, state: 'open', limit: 30 }, fetchFn);
      similar = findSimilarIssues(title, openIssues);
    } catch {
      // Best-effort duplicate check
    }

    const printPreview = () => {
      write('');
      write(
        `TaskSnap  @${developer.username} -> ${settings.repository}${gitCtx.branch ? ` (${gitCtx.branch})` : ''}`,
      );
      if (similar.length > 0) {
        write(
          `! Similar open issue(s): ${similar.map((s) => `#${s.number} "${s.title}"`).join(', ')}`,
        );
      }
      write('────────────────────────────────────────────────────────');
      write(`Title: ${title}`);
      write('');
      write(description);
      write('────────────────────────────────────────────────────────');
    };

    printPreview();

    if (!isInteractive(input) && !io.input) {
      write('Non-interactive shell without TTY: run interactively to confirm & add.');
      return 1;
    }

    while (true) {
      const choice = (
        await rl.question('[Enter] Confirm & Add   [e] Edit   [c] Cancel > ')
      )
        .trim()
        .toLowerCase();

      if (choice === '' || choice === 'y' || choice === 'yes') {
        const issue = await createCentralizedIssue(
          { title, description, developer, cfg },
          fetchFn,
        );
        const location =
          issue.mode === 'github' ? issue.url : `Demo Repo (#${issue.number})`;
        write(`✓ Added #${issue.number}: ${issue.title} (${location})`);
        return 0;
      }

      if (choice === 'e' || choice === 'edit') {
        const externalEdited = !io.input ? editInExternalEditor(title, description) : null;
        if (externalEdited) {
          title = externalEdited.title;
          description = externalEdited.description;
        } else {
          const nextTitle = await rl.question('New title (Enter to keep current): ');
          if (nextTitle.trim()) {
            title = nextTitle.trim();
          }
          const nextDesc = await rl.question(
            'Additional note to append to description (Enter to keep current): ',
          );
          if (nextDesc.trim()) {
            description = `${description}\n\n${nextDesc.trim()}`.trim();
          }
        }
        printPreview();
        continue;
      }

      if (choice === 'c' || choice === 'n' || choice === 'no' || choice === 'q') {
        write('Cancelled — nothing was submitted.');
        return 0;
      }

      write('Please press Enter to confirm, "e" to edit, or "c" to cancel.');
    }
  } finally {
    rl.close();
  }
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    const resolved = fs.realpathSync(process.argv[1]);
    return import.meta.url === pathToFileURL(resolved).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
})();

if (isMain) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(
        `Error: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      process.exitCode = 1;
    });
}
