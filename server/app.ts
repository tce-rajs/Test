import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  clearRuntimeOverrides,
  getAppSettings,
  getConfig,
  saveRuntimeOverrides,
} from './config.js';
import { findSimilarIssues, type TaskContext } from '../shared/localRefiner.js';
import { refineTaskInput } from './services/aiRefiner.js';
import { createCentralizedIssue, listCentralizedIssues } from './services/githubService.js';
import { clearIdentityCache, resolveDeveloperIdentity } from './services/identityService.js';
import type { AIProvider, RuntimeOverrides } from './types.js';

function extractRequestOverrides(req: express.Request): RuntimeOverrides {
  const githubToken = req.header('x-github-token') || undefined;
  const repository = req.header('x-github-repo') || undefined;
  const geminiApiKey = req.header('x-gemini-key') || undefined;
  const openaiApiKey = req.header('x-openai-key') || undefined;
  const anthropicApiKey = req.header('x-anthropic-key') || undefined;
  const aiProviderHeader = req.header('x-ai-provider') as AIProvider | undefined;

  return {
    githubToken,
    repository,
    geminiApiKey,
    openaiApiKey,
    anthropicApiKey,
    aiProvider: aiProviderHeader,
  };
}

async function resolveRequestDeveloper(
  req: express.Request,
  githubToken: string,
  fetchFn: typeof fetch,
) {
  const identity = await resolveDeveloperIdentity(githubToken, fetchFn);
  const customHandle = req.header('x-developer-handle')?.trim().replace(/^@/, '');
  if (customHandle) {
    return {
      ...identity,
      username: customHandle,
      displayName: customHandle,
      avatarUrl: customHandle === identity.username ? identity.avatarUrl : undefined,
    };
  }
  return identity;
}

export function createApp(fetchFn: typeof fetch = fetch) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Automatic developer identification + current workspace mode
  app.get('/api/me', async (req, res) => {
    try {
      const cfg = getConfig(extractRequestOverrides(req));
      const developer = await resolveRequestDeveloper(req, cfg.githubToken, fetchFn);
      const settings = getAppSettings(cfg);
      res.json({ developer, settings });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to identify developer',
      });
    }
  });

  // Lightweight team/repo setup endpoint (persists optional runtime settings)
  app.post('/api/settings', async (req, res) => {
    try {
      const body = req.body as RuntimeOverrides & { reset?: boolean };
      if (body.reset) {
        clearRuntimeOverrides();
      } else {
        saveRuntimeOverrides({
          repository: body.repository,
          githubToken: body.githubToken,
          aiProvider: body.aiProvider,
          geminiApiKey: body.geminiApiKey,
          openaiApiKey: body.openaiApiKey,
          anthropicApiKey: body.anthropicApiKey,
        });
      }
      clearIdentityCache();
      const cfg = getConfig();
      const developer = await resolveDeveloperIdentity(cfg.githubToken, fetchFn);
      const settings = getAppSettings(cfg);
      res.json({ developer, settings });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to update settings',
      });
    }
  });

  // Convert rough developer note into professional task title & description
  app.post('/api/tasks/refine', async (req, res) => {
    try {
      const { rawInput, context } = req.body as {
        rawInput?: string;
        context?: TaskContext;
      };
      if (!rawInput || typeof rawInput !== 'string' || !rawInput.trim()) {
        res.status(400).json({ error: 'Please describe your task before refining.' });
        return;
      }
      if (rawInput.length > 8000) {
        res.status(400).json({ error: 'Input is too long (max 8000 characters).' });
        return;
      }

      const cfg = getConfig(extractRequestOverrides(req));
      const developer = await resolveRequestDeveloper(req, cfg.githubToken, fetchFn);
      const refined = await refineTaskInput(rawInput, developer, cfg, fetchFn, context);

      let similarIssues: ReturnType<typeof findSimilarIssues> = [];
      try {
        const openIssues = await listCentralizedIssues({ cfg, state: 'open', limit: 30 }, fetchFn);
        similarIssues = findSimilarIssues(refined.title, openIssues);
      } catch {
        // Duplicate check is best-effort and never blocks refinement
      }

      res.json({ refined, developer, similarIssues });
    } catch (error) {
      res.status(502).json({
        error: error instanceof Error ? error.message : 'AI refinement failed',
      });
    }
  });

  // Explicit developer approval -> create GitHub Issue in centralized repository
  app.post('/api/tasks', async (req, res) => {
    try {
      const { title, description, approved } = req.body as {
        title?: string;
        description?: string;
        approved?: boolean;
      };

      if (approved !== true) {
        res.status(400).json({
          error: 'Explicit developer approval is required before submitting to GitHub.',
        });
        return;
      }

      if (!title || typeof title !== 'string' || !title.trim()) {
        res.status(400).json({ error: 'Task title cannot be empty.' });
        return;
      }

      const cfg = getConfig(extractRequestOverrides(req));
      const developer = await resolveRequestDeveloper(req, cfg.githubToken, fetchFn);
      const issue = await createCentralizedIssue(
        {
          title,
          description: typeof description === 'string' ? description : '',
          developer,
          cfg,
        },
        fetchFn,
      );

      res.status(201).json({ issue });
    } catch (error) {
      res.status(502).json({
        error: error instanceof Error ? error.message : 'Failed to create issue',
      });
    }
  });

  // Secondary centralized task tracking feed
  app.get('/api/tasks', async (req, res) => {
    try {
      const stateParam = req.query.state;
      const state =
        stateParam === 'closed' || stateParam === 'all' ? stateParam : 'open';
      const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);

      const cfg = getConfig(extractRequestOverrides(req));
      const issues = await listCentralizedIssues({ cfg, state, limit }, fetchFn);
      const settings = getAppSettings(cfg);
      res.json({ issues, settings });
    } catch (error) {
      res.status(502).json({
        error: error instanceof Error ? error.message : 'Failed to load repository tasks',
      });
    }
  });

  // Serve built frontend in production when dist exists
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}
