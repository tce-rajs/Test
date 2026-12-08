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

  // Feed scripted answers asynchronously as readline prompts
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
  let demoPath: string;

  beforeEach(() => {
    clearIdentityCache();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tasksnap-cli-'));
    demoPath = path.join(tempDir, 'demo-issues.json');
    process.env.DEMO_ISSUES_PATH = demoPath;
    process.env.TASKSNAP_DISABLE_GH_CLI = '1';
    delete process.env.GITHUB_TOKEN;
    delete process.env.GITHUB_REPOSITORY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
  });

  afterEach(() => {
    delete process.env.DEMO_ISSUES_PATH;
    delete process.env.TASKSNAP_DISABLE_GH_CLI;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('refines rough arg and creates issue on Enter confirmation', async () => {
    const io = createInteractiveStreams(['']);
    const code = await runCli(['fixed', 'jwt', 'expiry', 'bug', 'on', 'safari'], io);

    expect(code).toBe(0);
    expect(io.getOutput()).toContain('Added #1:');
    const saved = JSON.parse(fs.readFileSync(demoPath, 'utf8'));
    expect(saved).toHaveLength(1);
    expect(saved[0].title.toLowerCase()).toContain('jwt');
  });

  it('allows editing title before confirming in CLI', async () => {
    const io = createInteractiveStreams(['e', 'Fix Safari JWT refresh race', '', '']);
    const code = await runCli(['fixed jwt bug'], io);

    expect(code).toBe(0);
    const saved = JSON.parse(fs.readFileSync(demoPath, 'utf8'));
    expect(saved).toHaveLength(1);
    expect(saved[0].title).toBe('Fix Safari JWT refresh race');
  });

  it('cancels cleanly without submitting when user presses c', async () => {
    const io = createInteractiveStreams(['c']);
    const code = await runCli(['need to refactor cache layer'], io);

    expect(code).toBe(0);
    expect(io.getOutput()).toContain('Cancelled');
    expect(fs.existsSync(demoPath)).toBe(false);
  });

  it('lists centralized todos with tasksnap list', async () => {
    const addIo = createInteractiveStreams(['']);
    await runCli(['implement webhook retries'], addIo);

    const listIo = createInteractiveStreams([]);
    const code = await runCli(['list', '--all'], listIo);

    expect(code).toBe(0);
    expect(listIo.getOutput()).toContain('#1 [open]');
    expect(listIo.getOutput()).toContain('webhook retries');
  });
});
