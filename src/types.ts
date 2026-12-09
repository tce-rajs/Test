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

export interface TaskDocument {
  id: string;
  title: string;
  author: string;
  branch: string;
  status: 'open' | 'closed';
  createdAt: string;
  description: string;
  filename: string;
  source: 'main' | 'branch';
  url?: string;
}

export interface DuplicateCluster {
  id: string;
  score: number;
  tasks: Array<{
    id: string;
    title: string;
    author: string;
    branch: string;
    source: 'main' | 'branch';
    status: 'open' | 'closed';
  }>;
}

export interface TeamAnalysisReport {
  totalTasks: number;
  openTasks: number;
  closedTasks: number;
  mergedCount: number;
  unmergedBranchCount: number;
  byAuthor: Array<{
    author: string;
    branch: string;
    total: number;
    open: number;
    pendingMerge: number;
  }>;
  duplicateClusters: DuplicateCluster[];
}

export interface PushTaskResult {
  task: TaskDocument;
  commitUrl: string;
  prUrl?: string;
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
