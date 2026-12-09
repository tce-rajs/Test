import type {
  AppSettings,
  DeveloperIdentity,
  PushTaskResult,
  RefinedTask,
  SettingsUpdatePayload,
  SimilarIssueCandidate,
  TaskDocument,
  TeamAnalysisReport,
} from './types';

const LOCAL_HANDLE_KEY = 'tasksnap.developerHandle';

export function getSavedDeveloperHandle(): string {
  try {
    return localStorage.getItem(LOCAL_HANDLE_KEY) || '';
  } catch {
    return '';
  }
}

export function setSavedDeveloperHandle(handle: string): void {
  try {
    const clean = handle.trim().replace(/^@/, '');
    if (clean) {
      localStorage.setItem(LOCAL_HANDLE_KEY, clean);
    } else {
      localStorage.removeItem(LOCAL_HANDLE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const localHandle = getSavedDeveloperHandle();
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(localHandle ? { 'x-developer-handle': localHandle } : {}),
      ...(init?.headers || {}),
    },
  });

  const payload = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(payload.error || `Request failed (${res.status})`);
  }
  return payload;
}

export function fetchIdentityAndSettings(): Promise<{
  developer: DeveloperIdentity;
  branch: string;
  settings: AppSettings;
}> {
  return requestJson('/api/me');
}

export function updateSettings(payload: SettingsUpdatePayload): Promise<{
  developer: DeveloperIdentity;
  branch: string;
  settings: AppSettings;
}> {
  return requestJson('/api/settings', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function refineTask(
  params: {
    rawInput: string;
    followUp?: {
      instruction: string;
      currentTitle: string;
      currentDescription: string;
    };
  },
  signal?: AbortSignal,
): Promise<{
  refined: RefinedTask;
  developer: DeveloperIdentity;
  similarIssues?: SimilarIssueCandidate[];
}> {
  return requestJson('/api/tasks/refine', {
    method: 'POST',
    body: JSON.stringify(params),
    signal,
  });
}

export function approveAndPushTask(params: {
  title: string;
  description: string;
  branch?: string;
}): Promise<PushTaskResult> {
  return requestJson('/api/tasks', {
    method: 'POST',
    body: JSON.stringify({
      title: params.title,
      description: params.description,
      branch: params.branch,
      approved: true,
    }),
  });
}

export function fetchTasks(status: 'open' | 'closed' | 'all' = 'all'): Promise<{
  tasks: TaskDocument[];
  analysis: TeamAnalysisReport;
  settings: AppSettings;
}> {
  return requestJson(`/api/tasks?status=${encodeURIComponent(status)}`);
}

export function mergeBranch(branch: string): Promise<{ mergedFiles: number }> {
  return requestJson('/api/branches/merge', {
    method: 'POST',
    body: JSON.stringify({ branch }),
  });
}
