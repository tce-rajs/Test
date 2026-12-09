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

export function slugifyTaskTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 42);
  return slug || 'task';
}

export function makeTaskFilename(title: string, id: string, isoDate: string): string {
  const stamp = isoDate.replace(/[:.]/g, '-').slice(0, 19);
  return `${stamp}-${slugifyTaskTitle(title)}-${id}.md`;
}

export function serializeTaskMarkdown(doc: {
  id: string;
  title: string;
  author: string;
  branch: string;
  status: 'open' | 'closed';
  createdAt: string;
  description: string;
}): string {
  const safeTitle = doc.title.replace(/"/g, '\\"').trim();
  const body = doc.description.trim();
  return [
    '---',
    `id: ${doc.id}`,
    `title: "${safeTitle}"`,
    `author: ${doc.author}`,
    `branch: ${doc.branch}`,
    `status: ${doc.status}`,
    `createdAt: ${doc.createdAt}`,
    '---',
    '',
    body,
    '',
  ].join('\n');
}

export function parseTaskMarkdown(
  raw: string,
  meta: { filename: string; branch: string; source: 'main' | 'branch'; url?: string },
): TaskDocument | null {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return null;

  const frontmatter = match[1];
  const description = match[2].trim();
  const fields: Record<string, string> = {};

  for (const line of frontmatter.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) {
      val = val.slice(1, -1).replace(/\\"/g, '"');
    }
    fields[key] = val;
  }

  if (!fields.title) return null;

  return {
    id: fields.id || meta.filename.replace(/\.md$/, ''),
    title: fields.title,
    author: fields.author || 'unknown',
    branch: fields.branch || meta.branch,
    status: fields.status === 'closed' ? 'closed' : 'open',
    createdAt: fields.createdAt || new Date(0).toISOString(),
    description,
    filename: meta.filename,
    source: meta.source,
    url: meta.url,
  };
}
