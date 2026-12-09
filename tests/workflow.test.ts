import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';
import { clearIdentityCache } from '../server/services/identityService.js';
import { refineLocally } from '../shared/localRefiner.js';
import { analyzeTeamTasks } from '../shared/taskAnalyzer.js';

describe('TaskSnap Branch-Based Todo & Analyzer Workflow', () => {
  let tempDir: string;
  let demoBranchesDir: string;

  beforeEach(() => {
    clearIdentityCache();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tasksnap-test-'));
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

  it('automatically identifies developer and assigns individual branch tasks/<username>', async () => {
    const app = createApp();
    const res = await request(app).get('/api/me');

    expect(res.status).toBe(200);
    expect(res.body.developer.username.length).toBeGreaterThan(0);
    expect(res.body.branch).toBe(`tasks/${res.body.developer.username}`);
    expect(res.body.settings.mode).toBe('demo');
  });

  it('supports mobile device developer handle override even with shared team GitHub token', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === 'https://api.github.com/user') {
        return new Response(
          JSON.stringify({ login: 'team-bot', name: 'Team Bot' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const app = createApp(mockFetch as typeof fetch);
    const res = await request(app)
      .get('/api/me')
      .set('x-github-token', 'ghp_shared_team_token')
      .set('x-developer-handle', '@mobile-dev');

    expect(res.status).toBe(200);
    expect(res.body.developer.username).toBe('mobile-dev');
    expect(res.body.branch).toBe('tasks/mobile-dev');
  });

  it('rephrases rough developer phrases into grammatical titles without verbatim repetition', () => {
    const crash = refineLocally('login page crash when user click submit without email');
    expect(crash.title).toBe('Fix login page crashing when clicking submit without email');
    expect(crash.description).toContain('Investigate and resolve');
    expect(crash.description).not.toContain('Primary target:');

    const makeSticky = refineLocally('make header sticky on mobile');
    expect(makeSticky.title).toBe('Make header sticky on mobile');

    const slowApi = refineLocally('api slow when loading 500 users');
    expect(slowApi.title).toContain('API performance');
    expect(slowApi.title).not.toContain('Optimize api slow');

    const cantLogout = refineLocally('user cant logout properly');
    expect(cantLogout.title).toBe('Fix user unable to log out properly');

    const csvBtn = refineLocally('we have to add button to export csv');
    expect(csvBtn.title).toBe('Add button to export CSV');
  });

  it('supports conversational follow-up refinement in AI chatbox', async () => {
    const app = createApp();
    const first = await request(app)
      .post('/api/tasks/refine')
      .send({ rawInput: 'fix login crash when user clicks submit without email' });
    expect(first.status).toBe(200);

    const followUp = await request(app)
      .post('/api/tasks/refine')
      .send({
        rawInput: 'fix login crash when user clicks submit without email',
        followUp: {
          instruction: 'make it shorter',
          currentTitle: first.body.refined.title,
          currentDescription: first.body.refined.description,
        },
      });
    expect(followUp.status).toBe(200);
    expect(followUp.body.refined.description).not.toContain('### Details');
  });

  it('enforces explicit developer approval before pushing to branch', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/tasks')
      .send({
        title: 'Should fail without approval',
        description: 'Details',
        approved: false,
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Explicit developer approval');
  });

  it('pushes tasks to separate developer branches, detects cross-branch duplicates, and merges into main', async () => {
    const app = createApp();

    const pushAlex = await request(app)
      .post('/api/tasks')
      .set('x-developer-handle', 'alex')
      .send({
        title: 'Fix JWT refresh race condition on Safari mobile',
        description: '### Summary\nFix token expiry race.',
        approved: true,
      });
    expect(pushAlex.status).toBe(201);
    expect(pushAlex.body.task.branch).toBe('tasks/alex');

    const pushPriya = await request(app)
      .post('/api/tasks')
      .set('x-developer-handle', 'priya')
      .send({
        title: 'Fix JWT refresh race on mobile Safari browser',
        description: '### Summary\nToken refresh fails on Safari.',
        approved: true,
      });
    expect(pushPriya.status).toBe(201);
    expect(pushPriya.body.task.branch).toBe('tasks/priya');

    const analyzeRes = await request(app).get('/api/analyze');
    expect(analyzeRes.status).toBe(200);
    expect(analyzeRes.body.analysis.totalTasks).toBe(2);
    expect(analyzeRes.body.analysis.unmergedBranchCount).toBe(2);
    expect(analyzeRes.body.analysis.duplicateClusters).toHaveLength(1);

    const mergeRes = await request(app)
      .post('/api/branches/merge')
      .send({ branch: 'tasks/alex' });
    expect(mergeRes.status).toBe(200);
    expect(mergeRes.body.mergedFiles).toBe(1);

    const afterMerge = await request(app).get('/api/analyze');
    expect(afterMerge.body.analysis.mergedCount).toBe(1);
    expect(afterMerge.body.analysis.unmergedBranchCount).toBe(1);
    expect(afterMerge.body.analysis.totalTasks).toBe(2);

    // Second todo by Alex should append to the same tasks/alex.md file cleanly
    const secondAlex = await request(app)
      .post('/api/tasks')
      .set('x-developer-handle', 'alex')
      .send({
        title: 'Add loading spinner to login button',
        description: '### Summary\nShow spinner while authenticating.',
        approved: true,
      });
    expect(secondAlex.status).toBe(201);
    expect(secondAlex.body.task.filename).toBe('tasks/alex.md');

    const alexMergedFile = fs.readFileSync(
      path.join(demoBranchesDir, 'tasks', 'alex', 'tasks', 'alex.md'),
      'utf8',
    );
    expect(alexMergedFile).toContain('Fix JWT refresh race condition on Safari mobile');
    expect(alexMergedFile).toContain('Add loading spinner to login button');
  });

  it('creates developer branch, commits single tasks/<user>.md file, and opens rolling PR via GitHub API', async () => {
    let createdBranchRef: string | null = null;
    let committedPath: string | null = null;
    let committedContent = '';
    let createdPrHead: string | null = null;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.github.com/user') {
        return new Response(JSON.stringify({ login: 'alex-dev', name: 'Alex' }), { status: 200 });
      }
      if (url === 'https://api.github.com/repos/tce-rajs/Test') {
        return new Response(JSON.stringify({ default_branch: 'main' }), { status: 200 });
      }
      if (url === 'https://api.github.com/repos/tce-rajs/Test/git/ref/heads/tasks%2Falex-dev') {
        return new Response('Not found', { status: 404 });
      }
      if (url === 'https://api.github.com/repos/tce-rajs/Test/git/ref/heads/main') {
        return new Response(JSON.stringify({ object: { sha: 'abc123mainsha' } }), { status: 200 });
      }
      if (url === 'https://api.github.com/repos/tce-rajs/Test/git/refs' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { ref: string };
        createdBranchRef = body.ref;
        return new Response(JSON.stringify({ ref: body.ref }), { status: 201 });
      }
      if (
        url.startsWith('https://api.github.com/repos/tce-rajs/Test/contents/tasks/alex-dev.md') &&
        (!init?.method || init.method === 'GET')
      ) {
        return new Response('Not found', { status: 404 });
      }
      if (
        url === 'https://api.github.com/repos/tce-rajs/Test/contents/tasks/alex-dev.md' &&
        init?.method === 'PUT'
      ) {
        const body = JSON.parse(String(init.body)) as { content: string };
        committedPath = url;
        committedContent = Buffer.from(body.content, 'base64').toString('utf8');
        return new Response(
          JSON.stringify({
            content: { html_url: 'https://github.com/tce-rajs/Test/blob/tasks/alex-dev/tasks/alex-dev.md' },
            commit: { html_url: 'https://github.com/tce-rajs/Test/commit/def456' },
          }),
          { status: 201 },
        );
      }
      if (url.startsWith('https://api.github.com/repos/tce-rajs/Test/pulls?')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url === 'https://api.github.com/repos/tce-rajs/Test/pulls' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { head: string };
        createdPrHead = body.head;
        return new Response(
          JSON.stringify({ html_url: 'https://github.com/tce-rajs/Test/pull/7' }),
          { status: 201 },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const app = createApp(mockFetch as typeof fetch);
    const res = await request(app)
      .post('/api/tasks')
      .set('x-github-token', 'ghp_live')
      .set('x-github-repo', 'tce-rajs/Test')
      .send({
        title: 'Add CSV export button',
        description: '### Summary\nExport todos to CSV.',
        approved: true,
      });

    expect(res.status).toBe(201);
    expect(res.body.mode).toBe('github');
    expect(createdBranchRef).toBe('refs/heads/tasks/alex-dev');
    expect(committedPath).toBe('https://api.github.com/repos/tce-rajs/Test/contents/tasks/alex-dev.md');
    expect(committedContent).toContain('# Todos — @alex-dev');
    expect(committedContent).toContain('## [ ] Add CSV export button');
    expect(createdPrHead).toBe('tasks/alex-dev');
    expect(res.body.prUrl).toBe('https://github.com/tce-rajs/Test/pull/7');
  });

  it('analyzes task documents cleanly with analyzeTeamTasks', () => {
    const report = analyzeTeamTasks([
      {
        id: '1',
        title: 'Fix upload rate limiter timeout',
        author: 'alex',
        branch: 'main',
        status: 'open',
        createdAt: '2026-12-09T10:00:00Z',
        description: 'Rate limiter times out on /api/upload',
        filename: '1.md',
        source: 'main',
      },
      {
        id: '2',
        title: 'Fix /api/upload rate limiter timeout bug',
        author: 'sam',
        branch: 'tasks/sam',
        status: 'open',
        createdAt: '2026-12-09T10:05:00Z',
        description: 'Timeout on /api/upload rate limiter',
        filename: '2.md',
        source: 'branch',
      },
    ]);

    expect(report.totalTasks).toBe(2);
    expect(report.duplicateClusters).toHaveLength(1);
    expect(report.byAuthor).toHaveLength(2);
  });
});
