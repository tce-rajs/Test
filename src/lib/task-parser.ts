import { toLocalISODate } from "@/lib/utils";
import type { Group, Member, TaskKind, TaskStatus } from "@/types";

export interface ParsedQuickTask {
  title: string;
  isMajor: boolean;
  kind: TaskKind;
  branch: string;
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
  let kind: TaskKind = "feature";
  let branch = "";
  let groupId: string | null = null;
  let assigneeId: string | null = null;
  let dueDate: string | null = null;
  let status: TaskStatus = "todo";

  if (/(?:^|\s)(!major|!!|!m|!p0|\[major\])(?=\s|$)/i.test(text)) {
    isMajor = true;
    text = text.replace(/(?:^|\s)(!major|!!|!m|!p0|\[major\])(?=\s|$)/gi, " ");
  }

  if (/(?:^|\s)!hotfix(?=\s|$)/i.test(text)) {
    kind = "hotfix";
    isMajor = true;
    text = text.replace(/(?:^|\s)!hotfix(?=\s|$)/gi, " ");
  } else if (/(?:^|\s)(!bug|!fix)(?=\s|$)/i.test(text)) {
    kind = "bug";
    text = text.replace(/(?:^|\s)(!bug|!fix)(?=\s|$)/gi, " ");
  } else if (/(?:^|\s)!qa(?=\s|$)/i.test(text)) {
    kind = "qa";
    text = text.replace(/(?:^|\s)!qa(?=\s|$)/gi, " ");
  } else if (/(?:^|\s)!chore(?=\s|$)/i.test(text)) {
    kind = "chore";
    text = text.replace(/(?:^|\s)!chore(?=\s|$)/gi, " ");
  } else if (/(?:^|\s)!feature(?=\s|$)/i.test(text)) {
    kind = "feature";
    text = text.replace(/(?:^|\s)!feature(?=\s|$)/gi, " ");
  }

  if (/(?:^|\s)!blocked(?=\s|$)/i.test(text)) {
    status = "blocked";
    text = text.replace(/(?:^|\s)!blocked(?=\s|$)/gi, " ");
  }

  const branchMatch = text.match(/(?:^|\s)(?:branch|pr):([^\s]+)(?=\s|$)/i);
  if (branchMatch) {
    branch = branchMatch[1].trim();
    text = text.replace(branchMatch[0], " ");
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
    kind,
    branch,
    groupId,
    assigneeId,
    dueDate,
    status,
  };
}
