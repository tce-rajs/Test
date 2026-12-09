import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';
import { clearIdentityCache } from '../server/services/identityService.js';
import { refineLocally } from '../shared/localRefiner.js';

describe('TaskSnap MVP Submission Workflow', () => {
  let tempDir: string;
  let demoPath: string;

  beforeEach(() => {
    clearIdentityCache();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tasksnap-test-'));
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

  it('automatically identifies developer from local git/system when no GitHub token is set', async () => {
    const app = createApp();
    const res = await request(app).get('/api/me');

    expect(res.status).toBe(200);
    expect(res.body.developer).toBeTruthy();
    expect(res.body.developer.username.length).toBeGreaterThan(0);
    expect(['git', 'system']).toContain(res.body.developer.source);
    expect(res.body.settings.mode).toBe('demo');
  });

  it('automatically identifies developer from GitHub API when token is configured', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://api.github.com/user') {
        return new Response(
          JSON.stringify({
            login: 'octodev',
            name: 'Octo Dev',
            avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const app = createApp(mockFetch as typeof fetch);
    const res = await request(app)
      .get('/api/me')
      .set('x-github-token', 'ghp_test_token')
      .set('x-github-repo', 'acme/central-tasks');

    expect(res.status).toBe(200);
    expect(res.body.developer).toMatchObject({
      username: 'octodev',
      displayName: 'Octo Dev',
      source: 'github',
    });
    expect(res.body.settings.mode).toBe('github');
    expect(res.body.settings.repository).toBe('acme/central-tasks');
  });

  it('refines rough developer notes accurately and preserves technical details', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/tasks/refine')
      .send({
        rawInput: 'i just fixed jwt refresh race condition on /api/auth/refresh in safari mobile',
      });

    expect(res.status).toBe(200);
    expect(res.body.refined.title).toContain('Fix');
    expect(res.body.refined.title.toLowerCase()).toContain('jwt');
    expect(res.body.refined.description).toContain('### Summary');
    expect(res.body.refined.description).toContain('/api/auth/refresh');
    expect(res.body.refined.provider).toBe('local');
  });

  it('uses configured Gemini API for refinement when key is supplied', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        title: 'Add rate limiting to /api/upload endpoint',
                        description: '### Summary\nEnforce per-IP request limits on `/api/upload`.',
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Unexpected URL', { status: 500 });
    });

    const app = createApp(mockFetch as typeof fetch);
    const res = await request(app)
      .post('/api/tasks/refine')
      .set('x-gemini-key', 'AIza-test')
      .send({ rawInput: 'need rate limiting on /api/upload before friday' });

    expect(res.status).toBe(200);
    expect(res.body.refined).toMatchObject({
      title: 'Add rate limiting to /api/upload endpoint',
      provider: 'gemini',
    });
  });

  it('enforces explicit developer approval before creating a task issue', async () => {
    const app = createApp();
    const res = await request(app)
      .post('/api/tasks')
      .send({
        title: 'Should fail without approval',
        description: 'Some description',
        approved: false,
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Explicit developer approval');
  });

  it('completes full demo submission flow: refine -> edit -> confirm & add -> list in centralized feed', async () => {
    const app = createApp();

    const refineRes = await request(app)
      .post('/api/tasks/refine')
      .send({ rawInput: 'need to add retry logic to webhook dispatcher when 503 happens' });
    expect(refineRes.status).toBe(200);

    const editedTitle = `${refineRes.body.refined.title} (Verified)`;
    const editedDescription = `${refineRes.body.refined.description}\n- Max 3 exponential retries`;

    const createRes = await request(app).post('/api/tasks').send({
      title: editedTitle,
      description: editedDescription,
      approved: true,
    });

    expect(createRes.status).toBe(201);
    expect(createRes.body.issue.number).toBe(1);
    expect(createRes.body.issue.title).toBe(editedTitle);
    expect(createRes.body.issue.description).toContain('Max 3 exponential retries');

    const listRes = await request(app).get('/api/tasks');
    expect(listRes.status).toBe(200);
    expect(listRes.body.issues).toHaveLength(1);
    expect(listRes.body.issues[0].title).toBe(editedTitle);
  });

  it('creates and lists GitHub Issues in centralized team repository with attribution', async () => {
    let createdPayload: { title?: string; body?: string; assignees?: string[] } = {};

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.github.com/user') {
        return new Response(
          JSON.stringify({ login: 'alex-dev', name: 'Alex Rivera' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'https://api.github.com/repos/acme/team-tasks/issues' && init?.method === 'POST') {
        createdPayload = JSON.parse(String(init.body));
        return new Response(
          JSON.stringify({
            id: 901,
            number: 42,
            title: createdPayload?.title,
            body: createdPayload?.body,
            state: 'open',
            html_url: 'https://github.com/acme/team-tasks/issues/42',
            created_at: '2026-12-08T10:00:00Z',
            updated_at: '2026-12-08T10:00:00Z',
            user: { login: 'alex-dev' },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('https://api.github.com/repos/acme/team-tasks/issues?')) {
        return new Response(
          JSON.stringify([
            {
              id: 901,
              number: 42,
              title: 'Fix Safari cookie refresh',
              body: '### Summary\nFix cookie.\n\n---\n*Documented by **Alex Rivera** (`@alex-dev`) via TaskSnap*',
              state: 'open',
              html_url: 'https://github.com/acme/team-tasks/issues/42',
              created_at: '2026-12-08T10:00:00Z',
              updated_at: '2026-12-08T10:00:00Z',
              user: { login: 'team-bot' },
            },
            {
              id: 902,
              number: 43,
              title: 'PR should be excluded',
              state: 'open',
              html_url: 'https://github.com/acme/team-tasks/pull/43',
              created_at: '2026-12-08T10:01:00Z',
              updated_at: '2026-12-08T10:01:00Z',
              pull_request: { url: 'https://api.github.com/repos/acme/team-tasks/pulls/43' },
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const app = createApp(mockFetch as typeof fetch);

    const createRes = await request(app)
      .post('/api/tasks')
      .set('x-github-token', 'ghp_live')
      .set('x-github-repo', 'acme/team-tasks')
      .send({
        title: 'Fix Safari cookie refresh',
        description: '### Summary\nFix cookie.',
        approved: true,
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.issue.number).toBe(42);
    expect(createRes.body.issue.mode).toBe('github');
    expect(createdPayload?.assignees).toEqual(['alex-dev']);
    expect(createdPayload?.body).toContain('Documented by **Alex Rivera** (`@alex-dev`)');

    const listRes = await request(app)
      .get('/api/tasks')
      .set('x-github-token', 'ghp_live')
      .set('x-github-repo', 'acme/team-tasks');

    expect(listRes.status).toBe(200);
    expect(listRes.body.issues).toHaveLength(1);
    expect(listRes.body.issues[0].author.username).toBe('alex-dev');
    expect(listRes.body.issues[0].description).toBe('### Summary\nFix cookie.');
  });

  it('serves the built frontend and health endpoint', async () => {
    const app = createApp();
    const healthRes = await request(app).get('/api/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body).toEqual({ ok: true });

    const htmlRes = await request(app).get('/');
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.text).toContain('TaskSnap');
  });

  it('parses stack traces into concise titles and detects similar open issues', async () => {
    const app = createApp();
    const trace = [
      "TypeError: Cannot read properties of undefined (reading 'token')",
      '    at refreshSession (src/auth/session.ts:42:18)',
      '    at processTicksAndRejections (node:internal/process/task_queues:95:5)',
    ].join('\n');

    const refineRes = await request(app)
      .post('/api/tasks/refine')
      .send({ rawInput: trace, context: { branch: 'fix/session-crash' } });

    expect(refineRes.status).toBe(200);
    expect(refineRes.body.refined.title).toContain('Fix TypeError');
    expect(refineRes.body.refined.title).toContain('session.ts:42:18');
    expect(refineRes.body.refined.description).toContain('src/auth/session.ts:42:18');
    expect(refineRes.body.refined.description).toContain('fix/session-crash');

    await request(app).post('/api/tasks').send({
      title: refineRes.body.refined.title,
      description: refineRes.body.refined.description,
      approved: true,
    });

    const dupCheck = await request(app)
      .post('/api/tasks/refine')
      .send({ rawInput: trace });
    expect(dupCheck.status).toBe(200);
    expect(dupCheck.body.similarIssues.length).toBeGreaterThan(0);
    expect(dupCheck.body.similarIssues[0].number).toBe(1);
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
});
