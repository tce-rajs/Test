import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../cli/tasksnap.js';
import { clearIdentityCache } from '../server/services/identityService.js';

function createInteractiveStreams(answers: string[]) {
  const input = new PassThrough() as PassThrough & { isTTY?: boolean };
  input.isTTY = true;
  const output = new PassThrough();
  let outputText = '';
  output.on('data', (chunk) => {
    outputText += String(chunk);
  });

  let idx = 0;
  const feedNext = () => {
    if (idx < answers.length) {
      input.write(`${answers[idx]}\n`);
      idx += 1;
      setTimeout(feedNext, 15);
    } else {
      input.end();
    }
  };
  setTimeout(feedNext, 15);

  return {
    input,
    output,
    getOutput: () => outputText,
  };
}

describe('TaskSnap Terminal CLI', () => {
  let tempDir: string;
  let demoBranchesDir: string;

  beforeEach(() => {
    clearIdentityCache();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tasksnap-cli-'));
    demoBranchesDir = path.join(tempDir, 'demo-branches');
    process.env.DEMO_BRANCHES_DIR = demoBranchesDir;
    process.env.DEMO_ISSUES_PATH = path.join(tempDir, 'demo-issues.json');
    process.env.TASKSNAP_DISABLE_GH_CLI = '1';
    delete process.env.GITHUB_TOKEN;
    delete process.env.GITHUB_REPOSITORY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
  });

  afterEach(() => {
    delete process.env.DEMO_BRANCHES_DIR;
    delete process.env.DEMO_ISSUES_PATH;
    delete process.env.TASKSNAP_DISABLE_GH_CLI;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('rephrases rough arg and pushes to individual branch on Enter confirmation', async () => {
    const io = createInteractiveStreams(['']);
    const code = await runCli(['fixed', 'jwt', 'expiry', 'bug', 'on', 'safari'], io);

    expect(code).toBe(0);
    expect(io.getOutput()).toContain('Pushed to tasks/');
    expect(fs.existsSync(demoBranchesDir)).toBe(true);
  });

  it('allows editing title before pushing in CLI', async () => {
    const io = createInteractiveStreams(['e', 'Fix Safari JWT refresh race', '', '']);
    const code = await runCli(['fixed jwt bug'], io);

    expect(code).toBe(0);
    expect(io.getOutput()).toContain('Fix Safari JWT refresh race');
  });

  it('cancels cleanly without pushing when user presses c', async () => {
    const io = createInteractiveStreams(['c']);
    const code = await runCli(['need to refactor cache layer'], io);

    expect(code).toBe(0);
    expect(io.getOutput()).toContain('Cancelled');
    expect(fs.existsSync(demoBranchesDir)).toBe(false);
  });

  it('lists, analyzes duplicates, and merges developer branches', async () => {
    await runCli(['--branch', 'tasks/alex', 'fix jwt refresh bug on safari'], createInteractiveStreams(['']));
    await runCli(['--branch', 'tasks/priya', 'fix jwt refresh bug on safari mobile'], createInteractiveStreams(['']));

    const listIo = createInteractiveStreams([]);
    expect(await runCli(['list'], listIo)).toBe(0);
    expect(listIo.getOutput()).toContain('2 todo(s)');

    const analyzeIo = createInteractiveStreams([]);
    expect(await runCli(['analyze'], analyzeIo)).toBe(0);
    expect(analyzeIo.getOutput()).toContain('Duplicates: 1');

    const mergeIo = createInteractiveStreams([]);
    expect(await runCli(['merge', 'tasks/alex'], mergeIo)).toBe(0);
    expect(mergeIo.getOutput()).toContain('Merged tasks/alex into main');
  });
});
