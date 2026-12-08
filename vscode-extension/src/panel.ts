import * as vscode from 'vscode';
import {
  findSimilarIssues,
  refineLocally,
  type SimilarIssueCandidate,
} from '../../shared/localRefiner';
import { resolveVsCodeDeveloper, type VsCodeDeveloper } from './auth';
import { gatherIdeContext, type IdeTaskContext } from './context';
import {
  createGithubIssueFromIde,
  isValidRepo,
  listRepoOpenIssues,
  type ExtensionIssue,
} from './github';
import { refineInIde, type IdeAiProvider } from './refiner';

export interface TodoTarget {
  uri: vscode.Uri;
  lineNumber: number;
  rawNote: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class TaskSnapPanel {
  private static currentPanel: TaskSnapPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private contextData: IdeTaskContext;
  private developer: VsCodeDeveloper;
  private todoTarget?: TodoTarget;
  private openIssues: ExtensionIssue[] = [];

  private constructor(
    panel: vscode.WebviewPanel,
    contextData: IdeTaskContext,
    developer: VsCodeDeveloper,
    initialText: string,
    todoTarget?: TodoTarget,
  ) {
    this.panel = panel;
    this.contextData = contextData;
    this.developer = developer;
    this.todoTarget = todoTarget;

    this.panel.onDidDispose(() => {
      TaskSnapPanel.currentPanel = undefined;
    });

    this.panel.webview.onDidReceiveMessage((msg) => {
      void this.handleMessage(msg);
    });

    this.render(initialText);
    void this.loadOpenIssuesForDuplicateCheck();
  }

  public static async open(
    initialText?: string,
    todoTarget?: TodoTarget,
  ): Promise<void> {
    const contextData = gatherIdeContext();
    const developer = await resolveVsCodeDeveloper(false, contextData.workspaceRoot);
    const seedText = (initialText ?? contextData.selectedText ?? '').trim();

    if (TaskSnapPanel.currentPanel) {
      TaskSnapPanel.currentPanel.contextData = contextData;
      TaskSnapPanel.currentPanel.developer = developer;
      TaskSnapPanel.currentPanel.todoTarget = todoTarget;
      TaskSnapPanel.currentPanel.panel.reveal(vscode.ViewColumn.Beside, false);
      TaskSnapPanel.currentPanel.render(seedText);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      'tasksnapQuickAdd',
      'TaskSnap — Quick Task',
      vscode.ViewColumn.Beside,
      { enableScripts: true, retainContextWhenHidden: false },
    );

    TaskSnapPanel.currentPanel = new TaskSnapPanel(
      panel,
      contextData,
      developer,
      seedText,
      todoTarget,
    );
  }

  private getConfig() {
    const cfg = vscode.workspace.getConfiguration('tasksnap');
    const configuredRepo = (cfg.get<string>('repository') || '').trim();
    const repo = configuredRepo || this.contextData.detectedRepo || '';
    const aiProvider = (cfg.get<IdeAiProvider>('aiProvider') || 'local') as IdeAiProvider;
    const apiKey = (cfg.get<string>('apiKey') || '').trim();
    return { repo, aiProvider, apiKey };
  }

  private async loadOpenIssuesForDuplicateCheck(): Promise<void> {
    const { repo } = this.getConfig();
    if (!this.developer.token || !isValidRepo(repo)) return;
    try {
      this.openIssues = await listRepoOpenIssues(repo, this.developer.token);
    } catch {
      this.openIssues = [];
    }
  }

  private async handleMessage(msg: {
    type: string;
    rawInput?: string;
    title?: string;
    description?: string;
  }) {
    const { repo, aiProvider, apiKey } = this.getConfig();

    if (msg.type === 'refine') {
      const raw = (msg.rawInput || '').trim();
      if (!raw) return;

      const local = refineLocally(raw, this.contextData);
      let similar: SimilarIssueCandidate[] = findSimilarIssues(local.title, this.openIssues);
      void this.panel.webview.postMessage({
        type: 'refined',
        title: local.title,
        description: local.description,
        provider: 'local',
        similar,
      });

      if (aiProvider !== 'local' && apiKey) {
        try {
          const remote = await refineInIde({
            rawInput: raw,
            provider: aiProvider,
            apiKey,
            context: this.contextData,
          });
          similar = findSimilarIssues(remote.title, this.openIssues);
          void this.panel.webview.postMessage({
            type: 'refined',
            title: remote.title,
            description: remote.description,
            provider: remote.provider,
            similar,
          });
        } catch {
          // Keep instant local draft if remote AI fails
        }
      }
      return;
    }

    if (msg.type === 'submit') {
      const title = (msg.title || '').trim();
      const description = (msg.description || '').trim();
      if (!title) {
        void this.panel.webview.postMessage({ type: 'error', message: 'Title cannot be empty.' });
        return;
      }

      let activeRepo = repo;
      if (!isValidRepo(activeRepo)) {
        const prompted = await vscode.window.showInputBox({
          title: 'Centralized Team Repository',
          prompt: 'Enter GitHub repository (owner/repo) for team tasks',
          placeHolder: 'acme-org/team-tasks',
          validateInput: (v) => (isValidRepo(v) ? null : 'Format must be owner/repo'),
        });
        if (!prompted) {
          void this.panel.webview.postMessage({ type: 'submitDone', ok: false });
          return;
        }
        activeRepo = prompted.trim();
        await vscode.workspace
          .getConfiguration('tasksnap')
          .update('repository', activeRepo, vscode.ConfigurationTarget.Workspace);
      }

      if (!this.developer.token) {
        this.developer = await resolveVsCodeDeveloper(true, this.contextData.workspaceRoot);
      }
      if (!this.developer.token) {
        void this.panel.webview.postMessage({
          type: 'error',
          message: 'GitHub sign-in is required to create an issue.',
        });
        void this.panel.webview.postMessage({ type: 'submitDone', ok: false });
        return;
      }

      try {
        const created = await createGithubIssueFromIde({
          repo: activeRepo,
          token: this.developer.token,
          title,
          description,
          developer: this.developer,
        });

        void this.panel.webview.postMessage({
          type: 'created',
          issue: created,
        });

        const actions = ['Open on GitHub'];
        if (this.todoTarget) {
          actions.unshift(`Link #${created.number} in TODO`);
        }

        const picked = await vscode.window.showInformationMessage(
          `TaskSnap: Created #${created.number} — ${created.title}`,
          ...actions,
        );

        if (picked === 'Open on GitHub') {
          void vscode.env.openExternal(vscode.Uri.parse(created.url));
        } else if (picked && this.todoTarget && picked.startsWith('Link #')) {
          await this.linkIssueIntoTodo(created.number);
        }
      } catch (err) {
        void this.panel.webview.postMessage({
          type: 'error',
          message: err instanceof Error ? err.message : 'Failed to create GitHub issue',
        });
      } finally {
        void this.panel.webview.postMessage({ type: 'submitDone', ok: true });
      }
    }
  }

  private async linkIssueIntoTodo(issueNumber: number): Promise<void> {
    if (!this.todoTarget) return;
    const doc = await vscode.workspace.openTextDocument(this.todoTarget.uri);
    const line = doc.lineAt(this.todoTarget.lineNumber);
    const updated = line.text.replace(/\b(TODO|FIXME)\b(?!\s*\(#\d+\))/i, `$1(#${issueNumber})`);
    if (updated === line.text) return;

    const edit = new vscode.WorkspaceEdit();
    edit.replace(this.todoTarget.uri, line.range, updated);
    await vscode.workspace.applyEdit(edit);
  }

  private render(initialText: string): void {
    const { repo } = this.getConfig();
    const initialDraft = initialText ? refineLocally(initialText, this.contextData) : null;
    const contextPills: string[] = [];
    if (this.contextData.branch) contextPills.push(`branch: ${this.contextData.branch}`);
    if (this.contextData.selectionLocation) contextPills.push(this.contextData.selectionLocation);

    this.panel.webview.html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <style>
    body {
      font-family: var(--vscode-font-family);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      padding: 16px;
      margin: 0;
    }
    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      margin-bottom: 12px;
      font-size: 12px;
      color: var(--vscode-descriptionForeground);
    }
    .pill {
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--vscode-badge-background);
      color: var(--vscode-badge-foreground);
      font-size: 11px;
    }
    label {
      display: block;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--vscode-descriptionForeground);
      margin: 12px 0 4px;
    }
    textarea, input[type="text"] {
      width: 100%;
      box-sizing: border-box;
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border: 1px solid var(--vscode-input-border, transparent);
      border-radius: 6px;
      padding: 8px 10px;
      font-family: inherit;
      font-size: 13px;
    }
    textarea.mono {
      font-family: var(--vscode-editor-font-family);
      font-size: 12px;
      line-height: 1.5;
    }
    .actions {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 14px;
      gap: 8px;
    }
    button.primary {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border: none;
      padding: 8px 16px;
      border-radius: 6px;
      font-weight: 600;
      cursor: pointer;
    }
    button.primary:disabled { opacity: 0.5; cursor: not-allowed; }
    .warn {
      margin-top: 8px;
      padding: 8px 10px;
      border-radius: 6px;
      font-size: 12px;
      background: var(--vscode-inputValidation-warningBackground);
      border: 1px solid var(--vscode-inputValidation-warningBorder);
    }
    .err {
      margin-top: 8px;
      padding: 8px 10px;
      border-radius: 6px;
      font-size: 12px;
      background: var(--vscode-inputValidation-errorBackground);
      border: 1px solid var(--vscode-inputValidation-errorBorder);
    }
    .ok {
      margin-top: 8px;
      padding: 8px 10px;
      border-radius: 6px;
      font-size: 12px;
      border: 1px solid var(--vscode-testing-iconPassed, #22c55e);
    }
  </style>
</head>
<body>
  <div class="meta">
    <span class="pill">@${escapeHtml(this.developer.username)}</span>
    <span>→ ${escapeHtml(repo || 'Set repo on submit')}</span>
    ${contextPills.map((p) => `<span class="pill">${escapeHtml(p)}</span>`).join('')}
  </div>

  <label for="raw">Rough Task Note or Stack Trace</label>
  <textarea id="raw" rows="3" autofocus placeholder="Describe what you worked on or need done...">${escapeHtml(initialText)}</textarea>

  <div id="preview" style="display:${initialText ? 'block' : 'none'}">
    <div id="similar" class="warn" style="display:none"></div>
    <label for="title">Editable Issue Title</label>
    <input id="title" type="text" value="${escapeHtml(initialDraft?.title || '')}" />

    <label for="desc">Editable Issue Description (Markdown)</label>
    <textarea id="desc" class="mono" rows="8">${escapeHtml(initialDraft?.description || '')}</textarea>
  </div>

  <div id="status"></div>

  <div class="actions">
    <span style="font-size:11px;color:var(--vscode-descriptionForeground)">Ctrl/Cmd + Enter to Confirm &amp; Add</span>
    <button id="submitBtn" class="primary" ${initialText ? '' : 'disabled'}>Confirm &amp; Add</button>
  </div>

  <script>
    const vscode = acquireVsCodeApi();
    const rawEl = document.getElementById('raw');
    const previewEl = document.getElementById('preview');
    const titleEl = document.getElementById('title');
    const descEl = document.getElementById('desc');
    const submitBtn = document.getElementById('submitBtn');
    const statusEl = document.getElementById('status');
    const similarEl = document.getElementById('similar');
    let manualEdits = false;
    let timer = null;

    rawEl.focus();

    rawEl.addEventListener('input', () => {
      const val = rawEl.value.trim();
      previewEl.style.display = val ? 'block' : 'none';
      submitBtn.disabled = !val;
      if (!val) {
        manualEdits = false;
        similarEl.style.display = 'none';
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!manualEdits) vscode.postMessage({ type: 'refine', rawInput: val });
      }, 150);
    });

    titleEl.addEventListener('input', () => { manualEdits = true; });
    descEl.addEventListener('input', () => { manualEdits = true; });

    function submit() {
      if (!titleEl.value.trim()) return;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Creating...';
      statusEl.innerHTML = '';
      vscode.postMessage({
        type: 'submit',
        title: titleEl.value,
        description: descEl.value,
      });
    }

    submitBtn.addEventListener('click', submit);
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && titleEl.value.trim()) {
        e.preventDefault();
        submit();
      }
    });

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg.type === 'refined' && !manualEdits) {
        titleEl.value = msg.title;
        descEl.value = msg.description;
        if (msg.similar && msg.similar.length > 0) {
          similarEl.style.display = 'block';
          similarEl.textContent = 'Similar open issue: ' + msg.similar.map((s) => '#' + s.number + ' ' + s.title).join(', ');
        } else {
          similarEl.style.display = 'none';
        }
      } else if (msg.type === 'error') {
        statusEl.innerHTML = '<div class="err">' + msg.message + '</div>';
      } else if (msg.type === 'created') {
        statusEl.innerHTML = '<div class="ok">Created #' + msg.issue.number + ': ' + msg.issue.title + '</div>';
        rawEl.value = '';
        titleEl.value = '';
        descEl.value = '';
        manualEdits = false;
        previewEl.style.display = 'none';
      } else if (msg.type === 'submitDone') {
        submitBtn.textContent = 'Confirm & Add';
        submitBtn.disabled = !titleEl.value.trim();
      }
    });
  </script>
</body>
</html>`;
  }
}
