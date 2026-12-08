import * as vscode from 'vscode';
import { resolveVsCodeDeveloper } from './auth';
import { gatherIdeContext } from './context';
import { isValidRepo, listRepoOpenIssues } from './github';
import { TaskSnapPanel, type TodoTarget } from './panel';
import { TodoCodeActionProvider } from './todoCodeAction';

export function activate(context: vscode.ExtensionContext): void {
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.text = '$(sparkle) TaskSnap';
  statusBar.tooltip = 'Quick Add Team Task (Ctrl+Alt+T)';
  statusBar.command = 'tasksnap.quickAdd';
  statusBar.show();
  context.subscriptions.push(statusBar);

  context.subscriptions.push(
    vscode.commands.registerCommand('tasksnap.quickAdd', () => {
      void TaskSnapPanel.open();
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('tasksnap.fromTodo', (arg?: TodoTarget) => {
      void TaskSnapPanel.open(arg?.rawNote, arg);
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('tasksnap.viewTasks', async () => {
      const ctx = gatherIdeContext();
      const cfg = vscode.workspace.getConfiguration('tasksnap');
      const repo = (cfg.get<string>('repository') || '').trim() || ctx.detectedRepo || '';
      if (!isValidRepo(repo)) {
        void vscode.window.showWarningMessage(
          'TaskSnap: Set tasksnap.repository (owner/repo) or open a GitHub repo workspace.',
        );
        return;
      }

      const dev = await resolveVsCodeDeveloper(true, ctx.workspaceRoot);
      if (!dev.token) return;

      const issues = await listRepoOpenIssues(repo, dev.token);
      if (issues.length === 0) {
        void vscode.window.showInformationMessage(`No open issues in ${repo}.`);
        return;
      }

      const picked = await vscode.window.showQuickPick(
        issues.map((i) => ({
          label: `#${i.number} ${i.title}`,
          description: `@${i.author}`,
          url: i.url,
        })),
        { placeHolder: `Open issues in ${repo}` },
      );

      if (picked) {
        void vscode.env.openExternal(vscode.Uri.parse(picked.url));
      }
    }),
  );

  context.subscriptions.push(
    vscode.languages.registerCodeActionsProvider(
      { scheme: 'file' },
      new TodoCodeActionProvider(),
      { providedCodeActionKinds: TodoCodeActionProvider.providedCodeActionKinds },
    ),
  );
}

export function deactivate(): void {
  // No persistent background handles
}
