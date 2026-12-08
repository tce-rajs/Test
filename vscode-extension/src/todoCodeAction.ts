import * as vscode from 'vscode';

const TODO_REGEX = /(?:\/\/|#|\/\*|\*|--)\s*(TODO|FIXME)(?:\s*\([^)]*\))?\s*:?\s*(.+)/i;

export class TodoCodeActionProvider implements vscode.CodeActionProvider {
  public static readonly providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];

  provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range | vscode.Selection,
  ): vscode.CodeAction[] {
    const line = document.lineAt(range.start.line);
    const match = line.text.match(TODO_REGEX);
    if (!match) return [];

    const tag = match[1].toUpperCase();
    const note = match[2].replace(/\*\/\s*$/, '').trim();
    if (!note) return [];

    const action = new vscode.CodeAction(
      `TaskSnap: Turn ${tag} into GitHub Issue`,
      vscode.CodeActionKind.QuickFix,
    );
    action.command = {
      command: 'tasksnap.fromTodo',
      title: `TaskSnap: Turn ${tag} into GitHub Issue`,
      arguments: [
        {
          uri: document.uri,
          lineNumber: line.lineNumber,
          rawNote: `${tag}: ${note}`,
        },
      ],
    };
    action.isPreferred = false;
    return [action];
  }
}
