import { toLocalISODate } from "@/lib/utils";
import type { Group, Member, TaskStatus } from "@/types";

export interface ParsedQuickTask {
  title: string;
  isMajor: boolean;
  groupId: string | null;
  assigneeId: string | null;
  dueDate: string | null;
  status: TaskStatus;
}

export function parseQuickTaskInput(
  raw: string,
  groups: Group[],
  members: Member[]
): ParsedQuickTask {
  let text = ` ${raw.trim()} `;
  let isMajor = false;
  let groupId: string | null = null;
  let assigneeId: string | null = null;
  let dueDate: string | null = null;
  let status: TaskStatus = "todo";

  if (/(?:^|\s)(!major|!!|!m|\[major\])(?=\s|$)/i.test(text)) {
    isMajor = true;
    text = text.replace(/(?:^|\s)(!major|!!|!m|\[major\])(?=\s|$)/gi, " ");
  }

  if (/(?:^|\s)!blocked(?=\s|$)/i.test(text)) {
    status = "blocked";
    text = text.replace(/(?:^|\s)!blocked(?=\s|$)/gi, " ");
  }

  for (const hashMatch of text.matchAll(/(?:^|\s)#([a-z0-9-_]+)(?=\s|$)/gi)) {
    const token = hashMatch[1].toLowerCase();
    const matchedGroup =
      groups.find(
        (g) =>
          g.slug.toLowerCase() === token ||
          g.id.toLowerCase() === token ||
          g.name.toLowerCase().replace(/\s+/g, "-") === token
      ) ?? groups.find((g) => g.name.toLowerCase().startsWith(token));
    if (matchedGroup) {
      groupId = matchedGroup.id;
      text = text.replace(hashMatch[0], " ");
      break;
    }
  }

  for (const mentionMatch of text.matchAll(/(?:^|\s)@([a-z0-9-_]+)(?=\s|$)/gi)) {
    const token = mentionMatch[1].toLowerCase();
    const matchedMember =
      members.find(
        (m) => m.id.toLowerCase() === token || m.name.toLowerCase() === token
      ) ?? members.find((m) => m.name.toLowerCase().startsWith(token));
    if (matchedMember) {
      assigneeId = matchedMember.id;
      text = text.replace(mentionMatch[0], " ");
      break;
    }
  }

  const now = new Date();
  if (/(?:^|\s)(today|tod)(?=\s|$)/i.test(text)) {
    dueDate = toLocalISODate(now);
    text = text.replace(/(?:^|\s)(today|tod)(?=\s|$)/gi, " ");
  } else if (/(?:^|\s)(tomorrow|tom)(?=\s|$)/i.test(text)) {
    const tom = new Date(now);
    tom.setDate(now.getDate() + 1);
    dueDate = toLocalISODate(tom);
    text = text.replace(/(?:^|\s)(tomorrow|tom)(?=\s|$)/gi, " ");
  } else {
    const isoMatch = text.match(/(?:^|\s)(\d{4}-\d{2}-\d{2})(?=\s|$)/);
    if (isoMatch) {
      dueDate = isoMatch[1];
      text = text.replace(isoMatch[0], " ");
    }
  }

  const title = text.replace(/\s+/g, " ").trim();
  return {
    title,
    isMajor,
    groupId,
    assigneeId,
    dueDate,
    status,
  };
}
