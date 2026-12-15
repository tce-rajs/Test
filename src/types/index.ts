export type TaskStatus = "todo" | "in_progress" | "blocked" | "done";

export type TaskKind = "feature" | "bug" | "hotfix" | "qa" | "chore";

export interface Group {
  id: string;
  name: string;
  slug: string;
  description: string;
  color: string;
  inviteCode: string;
  createdAt: string;
}

export interface Member {
  id: string;
  name: string;
  role: string;
  email?: string | null;
  initials: string;
  color: string;
  isAdmin: boolean;
}

export interface GroupInvite {
  id: string;
  groupId: string;
  identifier: string;
  role: string;
  invitedById: string | null;
  createdAt: string;
}

export interface Task {
  id: string;
  groupId: string;
  title: string;
  notes: string;
  isMajor: boolean;
  kind: TaskKind;
  branch: string;
  status: TaskStatus;
  assigneeId: string | null;
  createdById: string | null;
  dueDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MessageMeta {
  mode?: "local" | "gemini";
  referencedTaskIds?: string[];
  createdTaskId?: string;
}

export interface GroupMessage {
  id: string;
  groupId: string;
  authorId: string;
  authorName: string;
  authorType: "human" | "ai";
  content: string;
  relatedTaskId: string | null;
  meta: MessageMeta | null;
  createdAt: string;
}

export interface WorkspaceSnapshot {
  groups: Group[];
  members: Member[];
  groupMembers: Record<string, string[]>;
  tasks: Task[];
  messages: GroupMessage[];
  invites: GroupInvite[];
  aiConfiguredGroups: Record<string, boolean>;
}
