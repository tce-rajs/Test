export type IdentitySource = 'github' | 'git' | 'system';

export interface DeveloperIdentity {
  username: string;
  displayName: string;
  email?: string;
  avatarUrl?: string;
  source: IdentitySource;
}

export type AIProvider = 'gemini' | 'openai' | 'anthropic' | 'local';

export interface SimilarIssueCandidate {
  number: number;
  title: string;
  url: string;
  score: number;
}

export interface RefinedTask {
  title: string;
  description: string;
  suggestedLabels?: string[];
  provider: AIProvider;
  model: string;
}

export interface TaskIssue {
  id: number | string;
  number: number;
  title: string;
  description: string;
  state: 'open' | 'closed';
  url: string;
  createdAt: string;
  updatedAt: string;
  author: {
    username: string;
    displayName: string;
    avatarUrl?: string;
  };
  labels: Array<{ name: string; color: string }>;
  mode: 'github' | 'demo';
}

export interface AppSettings {
  repository: string;
  hasGithubToken: boolean;
  aiProvider: AIProvider;
  aiModel: string;
  mode: 'github' | 'demo';
}

export interface SettingsUpdatePayload {
  repository?: string;
  githubToken?: string;
  aiProvider?: AIProvider;
  geminiApiKey?: string;
  openaiApiKey?: string;
  anthropicApiKey?: string;
  reset?: boolean;
}
