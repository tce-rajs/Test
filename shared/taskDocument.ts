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

export function getDeveloperTodoFilePath(username: string): string {
  const safe = username
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-|-$/g, '');
  return `tasks/${safe || 'developer'}.md`;
}

export function formatTodoEntryBlock(doc: {
  id: string;
  title: string;
  status: 'open' | 'closed';
  createdAt: string;
  description: string;
}): string {
  const checkbox = doc.status === 'closed' ? '[x]' : '[ ]';
  const body = doc.description.trim();
  return [
    `<!-- tasksnap:start id=${doc.id} status=${doc.status} createdAt=${doc.createdAt} -->`,
    `## ${checkbox} ${doc.title.trim()}`,
    '',
    ...(body ? [body, ''] : []),
    `<!-- tasksnap:end id=${doc.id} -->`,
  ].join('\n');
}

/**
 * Appends a new todo entry to a developer's single Markdown file (`tasks/<user>.md`)
 * without duplicating entries that share the same id.
 */
export function appendTodoToDeveloperMarkdown(
  existingContent: string | null,
  author: string,
  newDoc: {
    id: string;
    title: string;
    status: 'open' | 'closed';
    createdAt: string;
    description: string;
  },
): string {
  const block = formatTodoEntryBlock(newDoc);
  const base = existingContent?.trim()
    ? existingContent.trim()
    : `# Todos — @${author}`;

  return `${base}\n\n${block}\n`;
}

/**
 * Parses all todo blocks inside a single `tasks/<user>.md` file.
 */
export function parseDeveloperTodoMarkdown(
  raw: string,
  meta: {
    author: string;
    filename: string;
    branch: string;
    source: 'main' | 'branch';
    url?: string;
  },
): TaskDocument[] {
  const results: TaskDocument[] = [];
  const blockRegex =
    /<!--\s*tasksnap:start\s+id=([^\s]+)\s+status=(open|closed)\s+createdAt=([^\s]+)\s*-->\r?\n([\s\S]*?)\r?\n<!--\s*tasksnap:end\s+id=\1\s*-->/g;

  let match: RegExpExecArray | null = blockRegex.exec(raw);
  while (match !== null) {
    const id = match[1];
    const status = match[2] === 'closed' ? 'closed' : 'open';
    const createdAt = match[3];
    const inner = match[4].trim();

    const lines = inner.split(/\r?\n/);
    const headingIdx = lines.findIndex((l) => /^##\s+\[[ xX]\]\s+/.test(l));
    if (headingIdx !== -1) {
      const title = lines[headingIdx].replace(/^##\s+\[[ xX]\]\s+/, '').trim();
      const description = lines.slice(headingIdx + 1).join('\n').trim();
      results.push({
        id,
        title,
        author: meta.author,
        branch: meta.branch,
        status,
        createdAt,
        description,
        filename: meta.filename,
        source: meta.source,
        url: meta.url,
      });
    }

    match = blockRegex.exec(raw);
  }

  return results;
}

/**
 * Merges two versions of the same developer's `.md` file by todo `id`
 * so demo-mode merges preserve all entries cleanly.
 */
export function mergeDeveloperTodoMarkdown(
  mainContent: string | null,
  branchContent: string,
  author: string,
): string {
  const mainDocs = mainContent
    ? parseDeveloperTodoMarkdown(mainContent, {
        author,
        filename: getDeveloperTodoFilePath(author),
        branch: 'main',
        source: 'main',
      })
    : [];
  const branchDocs = parseDeveloperTodoMarkdown(branchContent, {
    author,
    filename: getDeveloperTodoFilePath(author),
    branch: `tasks/${author}`,
    source: 'branch',
  });

  const byId = new Map<string, TaskDocument>();
  for (const d of mainDocs) byId.set(d.id, d);
  for (const d of branchDocs) byId.set(d.id, d);

  const blocks = Array.from(byId.values())
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((d) =>
      formatTodoEntryBlock({
        id: d.id,
        title: d.title,
        status: d.status,
        createdAt: d.createdAt,
        description: d.description,
      }),
    );

  return `# Todos — @${author}\n\n${blocks.join('\n\n')}\n`;
}
