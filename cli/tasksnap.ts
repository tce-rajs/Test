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
  getDeveloperBranchName,
  listAllBranchTasks,
  mergeBranchIntoMain,
  pushTaskToBranch,
} from '../server/services/branchSyncService.js';
import {
  detectWorkspaceGitContext,
  readLastCommitNote,
} from '../server/services/gitContextService.js';
import { resolveDeveloperIdentity } from '../server/services/identityService.js';
import { findSimilarIssues } from '../shared/localRefiner.js';
import { analyzeTeamTasks } from '../shared/taskAnalyzer.js';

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
  let subcommand: 'add' | 'list' | 'analyze' | 'merge' = 'add';
  let repoOverride = '';
  let branchOverride = '';
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--last-commit' || arg === '-l') {
      lastCommit = true;
    } else if (arg === '--no-context') {
      noContext = true;
    } else if (arg === '--repo' && argv[i + 1]) {
      repoOverride = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--repo=')) {
      repoOverride = arg.slice('--repo='.length);
    } else if (arg === '--branch' && argv[i + 1]) {
      branchOverride = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--branch=')) {
      branchOverride = arg.slice('--branch='.length);
    } else if (!arg.startsWith('-')) {
      positional.push(arg);
    }
  }

  if (positional[0] === 'list' || positional[0] === 'ls') {
    subcommand = 'list';
    positional.shift();
  } else if (positional[0] === 'analyze') {
    subcommand = 'analyze';
    positional.shift();
  } else if (positional[0] === 'merge') {
    subcommand = 'merge';
    positional.shift();
  }

  return {
    subcommand,
    lastCommit,
    noContext,
    repoOverride,
    branchOverride,
    rawArgText: positional.join(' ').trim(),
  };
}

function editInExternalEditor(
  title: string,
  description: string,
): { title: string; description: string } | null {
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
        'TaskSnap CLI — Push team todos to individual branches and analyze duplicates',
        '',
        'Usage:',
        '  tasksnap "rough task description"  Rephrase, approve, and push to tasks/<you>',
        '  tasksnap list                      List all todos across main and tasks/* branches',
        '  tasksnap analyze                   Show team summary and duplicate clusters',
        '  tasksnap merge tasks/<user>        Merge a developer todo branch into main',
        '  tasksnap --last-commit             Convert last commit into a todo',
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
  const targetBranch = parsedArgs.branchOverride || getDeveloperBranchName(developer.username);

  if (parsedArgs.subcommand === 'list') {
    const tasks = await listAllBranchTasks({ cfg }, fetchFn);
    write(`TaskSnap (${settings.repository}) — ${tasks.length} todo(s):`);
    for (const task of tasks) {
      write(`  [${task.source === 'main' ? 'main' : task.branch}] ${task.title} (@${task.author})`);
    }
    return 0;
  }

  if (parsedArgs.subcommand === 'analyze') {
    const tasks = await listAllBranchTasks({ cfg }, fetchFn);
    const report = analyzeTeamTasks(tasks);
    write(`Team Todo Analysis (${settings.repository})`);
    write(
      `  Total: ${report.totalTasks} | Merged (main): ${report.mergedCount} | Pending branches: ${report.unmergedBranchCount} | Duplicates: ${report.duplicateClusters.length}`,
    );
    for (const dev of report.byAuthor) {
      write(`  - @${dev.author} (${dev.branch}): ${dev.total} total, ${dev.pendingMerge} unmerged`);
    }
    for (const dup of report.duplicateClusters) {
      write(`  ! Duplicate cluster (${Math.round(dup.score * 100)}% overlap):`);
      for (const item of dup.tasks) {
        write(`      * "${item.title}" (@${item.author} on ${item.branch})`);
      }
    }
    return 0;
  }

  if (parsedArgs.subcommand === 'merge') {
    const branch = parsedArgs.rawArgText;
    if (!branch) {
      write('Specify a branch to merge, e.g. tasks/alex-dev');
      return 1;
    }
    const merged = await mergeBranchIntoMain({ cfg, branch }, fetchFn);
    write(`Merged ${branch} into main (${merged.mergedFiles} file(s)).`);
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
      const existing = await listAllBranchTasks({ cfg }, fetchFn);
      similar = findSimilarIssues(
        title,
        existing.map((t, idx) => ({
          number: idx + 1,
          title: `${t.title} (${t.branch})`,
          url: t.url || '',
        })),
      );
    } catch {
      // Best-effort duplicate check
    }

    const printPreview = () => {
      write('');
      write(`TaskSnap  @${developer.username} -> ${settings.repository} [${targetBranch}]`);
      if (similar.length > 0) {
        write(`! Possible duplicate: ${similar.map((s) => s.title).join(', ')}`);
      }
      write('────────────────────────────────────────────────────────');
      write(`Title: ${title}`);
      write('');
      write(description);
      write('────────────────────────────────────────────────────────');
    };

    printPreview();

    if (!isInteractive(input) && !io.input) {
      write('Non-interactive shell without TTY: run interactively to approve & push.');
      return 1;
    }

    while (true) {
      const choice = (
        await rl.question('[Enter] Approve & Push   [e] Edit   [c] Cancel > ')
      )
        .trim()
        .toLowerCase();

      if (choice === '' || choice === 'y' || choice === 'yes') {
        const pushed = await pushTaskToBranch(
          { title, description, developer, cfg, branchOverride: targetBranch },
          fetchFn,
        );
        write(`✓ Pushed to ${pushed.task.branch}: ${pushed.task.title}`);
        if (pushed.prUrl) {
          write(`  PR: ${pushed.prUrl}`);
        }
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
            'Follow-up instruction or note (Enter to keep current): ',
          );
          if (nextDesc.trim()) {
            const tweaked = await refineTaskInput(rawInput, developer, cfg, fetchFn, undefined, {
              instruction: nextDesc.trim(),
              currentTitle: title,
              currentDescription: description,
            });
            title = tweaked.title;
            description = tweaked.description;
          }
        }
        printPreview();
        continue;
      }

      if (choice === 'c' || choice === 'n' || choice === 'no' || choice === 'q') {
        write('Cancelled — nothing was pushed.');
        return 0;
      }

      write('Please press Enter to approve & push, "e" to edit, or "c" to cancel.');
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
