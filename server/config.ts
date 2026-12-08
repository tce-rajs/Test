import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { detectGhCliToken, detectWorkspaceGitContext } from './services/gitContextService.js';
import type { AIProvider, AppSettings, RuntimeOverrides } from './types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'runtime-config.json');

export interface ResolvedConfig {
  repository: string;
  githubToken: string;
  aiProvider: AIProvider;
  geminiApiKey: string;
  geminiModel: string;
  openaiApiKey: string;
  openaiModel: string;
  openaiBaseUrl: string;
  anthropicApiKey: string;
  anthropicModel: string;
  port: number;
  demoIssuesPath: string;
}

function readPersistedOverrides(): RuntimeOverrides {
  try {
    if (!fs.existsSync(CONFIG_FILE)) return {};
    const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
    return JSON.parse(raw) as RuntimeOverrides;
  } catch {
    return {};
  }
}

export function saveRuntimeOverrides(overrides: RuntimeOverrides): void {
  const existing = readPersistedOverrides();
  const merged: RuntimeOverrides = { ...existing };

  if (overrides.repository !== undefined) merged.repository = overrides.repository.trim();
  if (overrides.githubToken !== undefined) merged.githubToken = overrides.githubToken.trim();
  if (overrides.aiProvider !== undefined) merged.aiProvider = overrides.aiProvider;
  if (overrides.geminiApiKey !== undefined) merged.geminiApiKey = overrides.geminiApiKey.trim();
  if (overrides.openaiApiKey !== undefined) merged.openaiApiKey = overrides.openaiApiKey.trim();
  if (overrides.anthropicApiKey !== undefined) merged.anthropicApiKey = overrides.anthropicApiKey.trim();

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(merged, null, 2), 'utf8');
}

export function clearRuntimeOverrides(): void {
  if (fs.existsSync(CONFIG_FILE)) {
    fs.unlinkSync(CONFIG_FILE);
  }
}

function detectAIProvider(cfg: {
  explicit?: string;
  geminiApiKey: string;
  openaiApiKey: string;
  anthropicApiKey: string;
}): AIProvider {
  const explicit = cfg.explicit?.toLowerCase();
  if (explicit === 'gemini' && cfg.geminiApiKey) return 'gemini';
  if (explicit === 'openai' && cfg.openaiApiKey) return 'openai';
  if (explicit === 'anthropic' && cfg.anthropicApiKey) return 'anthropic';
  if (explicit === 'local') return 'local';

  if (cfg.geminiApiKey) return 'gemini';
  if (cfg.openaiApiKey) return 'openai';
  if (cfg.anthropicApiKey) return 'anthropic';
  return 'local';
}

export function getConfig(requestOverrides?: RuntimeOverrides): ResolvedConfig {
  const saved = readPersistedOverrides();

  const detectedGitRepo =
    process.env.TASKSNAP_DISABLE_GH_CLI === '1'
      ? ''
      : detectWorkspaceGitContext().detectedRepo || '';

  const repository =
    requestOverrides?.repository?.trim() ||
    saved.repository ||
    process.env.GITHUB_REPOSITORY?.trim() ||
    detectedGitRepo ||
    '';

  const githubToken =
    requestOverrides?.githubToken?.trim() ||
    saved.githubToken ||
    process.env.GITHUB_TOKEN?.trim() ||
    (process.env.TASKSNAP_DISABLE_GH_CLI === '1' ? '' : detectGhCliToken()) ||
    '';

  const geminiApiKey =
    requestOverrides?.geminiApiKey?.trim() ||
    saved.geminiApiKey ||
    process.env.GEMINI_API_KEY?.trim() ||
    '';

  const openaiApiKey =
    requestOverrides?.openaiApiKey?.trim() ||
    saved.openaiApiKey ||
    process.env.OPENAI_API_KEY?.trim() ||
    '';

  const anthropicApiKey =
    requestOverrides?.anthropicApiKey?.trim() ||
    saved.anthropicApiKey ||
    process.env.ANTHROPIC_API_KEY?.trim() ||
    '';

  const explicitProvider =
    requestOverrides?.aiProvider ||
    saved.aiProvider ||
    process.env.AI_PROVIDER?.trim();

  const aiProvider = detectAIProvider({
    explicit: explicitProvider,
    geminiApiKey,
    openaiApiKey,
    anthropicApiKey,
  });

  return {
    repository,
    githubToken,
    aiProvider,
    geminiApiKey,
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
    openaiApiKey,
    openaiModel: process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
    openaiBaseUrl: (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    anthropicApiKey,
    anthropicModel: process.env.ANTHROPIC_MODEL?.trim() || 'claude-3-5-haiku-latest',
    port: Number(process.env.PORT || 3001),
    demoIssuesPath: process.env.DEMO_ISSUES_PATH || path.join(DATA_DIR, 'demo-issues.json'),
  };
}

export function isGithubRepoValid(repo: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.trim()) && repo !== 'your-org/your-team-repo';
}

export function getAppSettings(cfg: ResolvedConfig): AppSettings {
  const liveGithub = Boolean(cfg.githubToken && isGithubRepoValid(cfg.repository));
  const modelMap: Record<AIProvider, string> = {
    gemini: cfg.geminiModel,
    openai: cfg.openaiModel,
    anthropic: cfg.anthropicModel,
    local: 'built-in-refiner',
  };

  return {
    repository: isGithubRepoValid(cfg.repository) ? cfg.repository : 'team/central-tasks (Demo)',
    hasGithubToken: Boolean(cfg.githubToken),
    aiProvider: cfg.aiProvider,
    aiModel: modelMap[cfg.aiProvider],
    mode: liveGithub ? 'github' : 'demo',
  };
}
