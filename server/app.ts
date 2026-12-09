import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { findSimilarIssues, type TaskContext } from '../shared/localRefiner.js';
import { analyzeTeamTasks } from '../shared/taskAnalyzer.js';
import {
  clearRuntimeOverrides,
  getAppSettings,
  getConfig,
  saveRuntimeOverrides,
} from './config.js';
import { refineTaskInput } from './services/aiRefiner.js';
import {
  getDeveloperBranchName,
  listAllBranchTasks,
  mergeBranchIntoMain,
  pushTaskToBranch,
} from './services/branchSyncService.js';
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

  // Automatic developer identification + developer branch + workspace mode
  app.get('/api/me', async (req, res) => {
    try {
      const cfg = getConfig(extractRequestOverrides(req));
      const developer = await resolveRequestDeveloper(req, cfg.githubToken, fetchFn);
      const settings = getAppSettings(cfg);
      res.json({
        developer,
        branch: getDeveloperBranchName(developer.username),
        settings,
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to identify developer',
      });
    }
  });

  // Lightweight team/repo setup endpoint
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
      const developer = await resolveRequestDeveloper(req, cfg.githubToken, fetchFn);
      const settings = getAppSettings(cfg);
      res.json({
        developer,
        branch: getDeveloperBranchName(developer.username),
        settings,
      });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to update settings',
      });
    }
  });

  // AI chatbox refinement + cross-branch duplicate check
  app.post('/api/tasks/refine', async (req, res) => {
    try {
      const { rawInput, context, followUp } = req.body as {
        rawInput?: string;
        context?: TaskContext;
        followUp?: {
          instruction: string;
          currentTitle: string;
          currentDescription: string;
        };
      };

      if (
        (!rawInput || typeof rawInput !== 'string' || !rawInput.trim()) &&
        !followUp?.instruction?.trim()
      ) {
        res.status(400).json({ error: 'Please describe your task before refining.' });
        return;
      }
      if (rawInput && rawInput.length > 8000) {
        res.status(400).json({ error: 'Input is too long (max 8000 characters).' });
        return;
      }

      const cfg = getConfig(extractRequestOverrides(req));
      const developer = await resolveRequestDeveloper(req, cfg.githubToken, fetchFn);
      const refined = await refineTaskInput(
        rawInput || '',
        developer,
        cfg,
        fetchFn,
        context,
        followUp,
      );

      let similarIssues: ReturnType<typeof findSimilarIssues> = [];
      try {
        const allTasks = await listAllBranchTasks({ cfg }, fetchFn);
        similarIssues = findSimilarIssues(
          refined.title,
          allTasks.map((t, idx) => ({
            number: idx + 1,
            title: `${t.title} (${t.branch})`,
            url: t.url || '',
          })),
        );
      } catch {
        // Best-effort cross-branch duplicate check
      }

      res.json({ refined, developer, similarIssues });
    } catch (error) {
      res.status(502).json({
        error: error instanceof Error ? error.message : 'AI refinement failed',
      });
    }
  });

  // Explicit developer approval -> commit & push task file to individual branch
  app.post('/api/tasks', async (req, res) => {
    try {
      const { title, description, approved, branch } = req.body as {
        title?: string;
        description?: string;
        approved?: boolean;
        branch?: string;
      };

      if (approved !== true) {
        res.status(400).json({
          error: 'Explicit developer approval is required before pushing to your branch.',
        });
        return;
      }

      if (!title || typeof title !== 'string' || !title.trim()) {
        res.status(400).json({ error: 'Task title cannot be empty.' });
        return;
      }

      const cfg = getConfig(extractRequestOverrides(req));
      const developer = await resolveRequestDeveloper(req, cfg.githubToken, fetchFn);
      const pushed = await pushTaskToBranch(
        {
          title,
          description: typeof description === 'string' ? description : '',
          developer,
          cfg,
          branchOverride: branch,
        },
        fetchFn,
      );

      res.status(201).json(pushed);
    } catch (error) {
      res.status(502).json({
        error: error instanceof Error ? error.message : 'Failed to push task to branch',
      });
    }
  });

  // Fetch consolidated tasks across main + unmerged individual branches + analysis
  app.get('/api/tasks', async (req, res) => {
    try {
      const statusParam = req.query.status;
      const cfg = getConfig(extractRequestOverrides(req));
      const allTasks = await listAllBranchTasks({ cfg }, fetchFn);
      const filtered =
        statusParam === 'open' || statusParam === 'closed'
          ? allTasks.filter((t) => t.status === statusParam)
          : allTasks;

      const analysis = analyzeTeamTasks(allTasks);
      const settings = getAppSettings(cfg);
      res.json({ tasks: filtered, analysis, settings });
    } catch (error) {
      res.status(502).json({
        error: error instanceof Error ? error.message : 'Failed to load repository tasks',
      });
    }
  });

  // Dedicated team & duplicate analyzer endpoint
  app.get('/api/analyze', async (req, res) => {
    try {
      const cfg = getConfig(extractRequestOverrides(req));
      const tasks = await listAllBranchTasks({ cfg }, fetchFn);
      const analysis = analyzeTeamTasks(tasks);
      const settings = getAppSettings(cfg);
      res.json({ tasks, analysis, settings });
    } catch (error) {
      res.status(502).json({
        error: error instanceof Error ? error.message : 'Failed to analyze team tasks',
      });
    }
  });

  // Merge an individual developer's todo branch into main
  app.post('/api/branches/merge', async (req, res) => {
    try {
      const { branch } = req.body as { branch?: string };
      if (!branch || !branch.trim()) {
        res.status(400).json({ error: 'Branch name is required.' });
        return;
      }
      const cfg = getConfig(extractRequestOverrides(req));
      const result = await mergeBranchIntoMain({ cfg, branch: branch.trim() }, fetchFn);
      res.json(result);
    } catch (error) {
      res.status(502).json({
        error: error instanceof Error ? error.message : 'Failed to merge branch',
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
