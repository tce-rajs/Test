import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  Group,
  GroupInvite,
  GroupMessage,
  Member,
  MessageMeta,
  Task,
  TaskKind,
  TaskStatus,
  WorkspaceSnapshot,
} from "@/types";

const globalForDb = globalThis as unknown as {
  __anchorDb?: DatabaseSync;
};

function getDbPath(): string {
  const dataDir = path.join(process.cwd(), "data");
  mkdirSync(dataDir, { recursive: true });
  return path.join(dataDir, "anchor.db");
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT 'indigo',
      invite_code TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS members (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Member',
      email TEXT,
      initials TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT 'slate',
      is_admin INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS group_members (
      group_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      PRIMARY KEY (group_id, member_id),
      FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
      FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      is_major INTEGER NOT NULL DEFAULT 0,
      kind TEXT NOT NULL DEFAULT 'feature',
      branch TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo',
      assignee_id TEXT,
      created_by_id TEXT,
      due_date TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
      FOREIGN KEY (assignee_id) REFERENCES members(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      author_type TEXT NOT NULL DEFAULT 'human',
      content TEXT NOT NULL,
      related_task_id TEXT,
      meta TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS group_invites (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      identifier TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Member',
      invited_by_id TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (group_id, identifier),
      FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE
    );
  `);

  const groupCols = db
    .prepare("PRAGMA table_info(groups)")
    .all() as Array<{ name: string }>;
  if (!groupCols.some((c) => c.name === "invite_code")) {
    db.exec("ALTER TABLE groups ADD COLUMN invite_code TEXT");
  }
  const missingInvite = db
    .prepare("SELECT id FROM groups WHERE invite_code IS NULL OR invite_code = ''")
    .all() as Array<{ id: string }>;
  const updateInvite = db.prepare(
    "UPDATE groups SET invite_code = ? WHERE id = ?"
  );
  for (const row of missingInvite) {
    updateInvite.run(crypto.randomUUID().slice(0, 8), row.id);
  }

  const memberCols = db
    .prepare("PRAGMA table_info(members)")
    .all() as Array<{ name: string }>;
  if (!memberCols.some((c) => c.name === "email")) {
    db.exec("ALTER TABLE members ADD COLUMN email TEXT");
  }
  if (!memberCols.some((c) => c.name === "is_admin")) {
    db.exec("ALTER TABLE members ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0");
  }

  const taskCols = db
    .prepare("PRAGMA table_info(tasks)")
    .all() as Array<{ name: string }>;
  if (!taskCols.some((c) => c.name === "kind")) {
    db.exec("ALTER TABLE tasks ADD COLUMN kind TEXT NOT NULL DEFAULT 'feature'");
  }
  if (!taskCols.some((c) => c.name === "branch")) {
    db.exec("ALTER TABLE tasks ADD COLUMN branch TEXT NOT NULL DEFAULT ''");
  }
}

function ensureSingleAdmin(db: DatabaseSync): void {
  const admins = db
    .prepare("SELECT id FROM members WHERE is_admin = 1 ORDER BY rowid ASC")
    .all() as Array<{ id: string }>;

  if (admins.length === 1) return;

  if (admins.length === 0) {
    const dedicated = db
      .prepare(
        `SELECT id FROM members
         WHERE id = 'you' OR LOWER(role) IN ('admin', 'owner')
         ORDER BY CASE WHEN id = 'you' THEN 0 ELSE 1 END, rowid ASC
         LIMIT 1`
      )
      .get() as { id: string } | undefined;

    if (dedicated) {
      db.prepare("UPDATE members SET is_admin = 1 WHERE id = ?").run(
        dedicated.id
      );
    } else {
      let adminId = "you";
      if (db.prepare("SELECT 1 FROM members WHERE id = ?").get(adminId)) {
        adminId = `admin-${crypto.randomUUID().slice(0, 4)}`;
      }
      db.prepare(
        "INSERT INTO members (id, name, role, initials, color, is_admin) VALUES (?, ?, ?, ?, ?, 1)"
      ).run(adminId, "Admin", "Admin", "AD", "indigo");
    }
    return;
  }

  // Strictly one admin: keep the first and demote extras
  const keepId = admins[0].id;
  db.prepare("UPDATE members SET is_admin = 0 WHERE id != ?").run(keepId);
}

function ensureMinimalDefaults(db: DatabaseSync): void {
  const groupRow = db.prepare("SELECT COUNT(*) AS count FROM groups").get() as {
    count: number;
  };
  const memberRow = db
    .prepare("SELECT COUNT(*) AS count FROM members")
    .get() as { count: number };

  const nowIso = new Date().toISOString();

  if (memberRow.count === 0) {
    db.prepare(
      "INSERT INTO members (id, name, role, initials, color, is_admin) VALUES (?, ?, ?, ?, ?, 1)"
    ).run("you", "Admin", "Admin", "AD", "indigo");
  }

  ensureSingleAdmin(db);

  // Single-group workspace: ensure one primary engineering group exists
  if (groupRow.count === 0) {
    db.prepare(
      "INSERT INTO groups (id, name, slug, description, color, invite_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(
      "dev-group",
      "Dev Team",
      "dev",
      "Tasks, bugs, branches, and @ai standup",
      "indigo",
      crypto.randomUUID().slice(0, 8),
      nowIso
    );
  }

  const primaryGroup = db
    .prepare("SELECT id FROM groups ORDER BY created_at ASC LIMIT 1")
    .get() as { id: string } | undefined;
  if (primaryGroup) {
    const allMembers = db
      .prepare("SELECT id FROM members")
      .all() as Array<{ id: string }>;
    const insertGm = db.prepare(
      "INSERT OR IGNORE INTO group_members (group_id, member_id) VALUES (?, ?)"
    );
    for (const m of allMembers) {
      insertGm.run(primaryGroup.id, m.id);
    }
  }
}

function migrateLegacyGlobalKeyIfAny(db: DatabaseSync): void {
  const legacyKey = db
    .prepare("SELECT value FROM settings WHERE key = ?")
    .get("gemini_api_key") as { value: string } | undefined;
  if (!legacyKey?.value) return;

  const targetGroup =
    (db.prepare("SELECT id FROM groups WHERE id = ?").get("dev-group") as
      | { id: string }
      | undefined) ??
    (db.prepare("SELECT id FROM groups ORDER BY created_at ASC LIMIT 1").get() as
      | { id: string }
      | undefined);

  if (targetGroup) {
    db.prepare(
      "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)"
    ).run(`gemini_api_key:${targetGroup.id}`, legacyKey.value);

    const legacyModel = db
      .prepare("SELECT value FROM settings WHERE key = ?")
      .get("gemini_model") as { value: string } | undefined;
    if (legacyModel?.value) {
      db.prepare(
        "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)"
      ).run(`gemini_model:${targetGroup.id}`, legacyModel.value);
    }
  }
  db.prepare("DELETE FROM settings WHERE key IN (?, ?)").run(
    "gemini_api_key",
    "gemini_model"
  );
}

export function getDb(): DatabaseSync {
  if (!globalForDb.__anchorDb) {
    const db = new DatabaseSync(getDbPath());
    initSchema(db);
    ensureMinimalDefaults(db);
    migrateLegacyGlobalKeyIfAny(db);
    globalForDb.__anchorDb = db;
  }
  return globalForDb.__anchorDb;
}

export function resetDbHandle(): void {
  if (globalForDb.__anchorDb) {
    try {
      globalForDb.__anchorDb.close();
    } catch {
      // ignore
    }
    globalForDb.__anchorDb = undefined;
  }
}

function mapTask(row: Record<string, unknown>): Task {
  return {
    id: String(row.id),
    groupId: String(row.group_id),
    title: String(row.title),
    notes: String(row.notes ?? ""),
    isMajor: Boolean(row.is_major),
    kind: (row.kind ? String(row.kind) : "feature") as TaskKind,
    branch: String(row.branch ?? ""),
    status: String(row.status) as TaskStatus,
    assigneeId: row.assignee_id ? String(row.assignee_id) : null,
    createdById: row.created_by_id ? String(row.created_by_id) : null,
    dueDate: row.due_date ? String(row.due_date) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapMessage(row: Record<string, unknown>): GroupMessage {
  let parsedMeta: MessageMeta | null = null;
  if (typeof row.meta === "string" && row.meta.trim()) {
    try {
      parsedMeta = JSON.parse(row.meta) as MessageMeta;
    } catch {
      parsedMeta = null;
    }
  }
  return {
    id: String(row.id),
    groupId: String(row.group_id),
    authorId: String(row.author_id),
    authorName: String(row.author_name),
    authorType: row.author_type === "ai" ? "ai" : "human",
    content: String(row.content),
    relatedTaskId: row.related_task_id ? String(row.related_task_id) : null,
    meta: parsedMeta,
    createdAt: String(row.created_at),
  };
}

export function getSetting(key: string): string | null {
  const db = getDb();
  const row = db
    .prepare("SELECT value FROM settings WHERE key = ?")
    .get(key) as { value: string } | undefined;
  return row ? row.value : null;
}

export function setSetting(key: string, value: string): void {
  const db = getDb();
  if (!value.trim()) {
    db.prepare("DELETE FROM settings WHERE key = ?").run(key);
    return;
  }
  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(key, value.trim());
}

export function getGroupGeminiApiKey(groupId: string): string | null {
  if (!groupId) return null;
  return getSetting(`gemini_api_key:${groupId}`);
}

export function setGroupGeminiApiKey(groupId: string, apiKey: string): void {
  if (!groupId) return;
  setSetting(`gemini_api_key:${groupId}`, apiKey);
}

export function getGroupGeminiModel(groupId: string): string | null {
  if (!groupId) return null;
  return getSetting(`gemini_model:${groupId}`);
}

export function setGroupGeminiModel(groupId: string, model: string): void {
  if (!groupId) return;
  setSetting(`gemini_model:${groupId}`, model);
}

export function getWorkspaceSnapshot(): WorkspaceSnapshot {
  const db = getDb();
  const primaryGroupRow = db
    .prepare("SELECT * FROM groups ORDER BY created_at ASC LIMIT 1")
    .get() as Record<string, unknown> | undefined;
  const groups: Group[] = primaryGroupRow
    ? [
        {
          id: String(primaryGroupRow.id),
          name: String(primaryGroupRow.name),
          slug: String(primaryGroupRow.slug),
          description: String(primaryGroupRow.description ?? ""),
          color: String(primaryGroupRow.color ?? "indigo"),
          inviteCode: String(primaryGroupRow.invite_code ?? ""),
          createdAt: String(primaryGroupRow.created_at),
        },
      ]
    : [];
  const primaryGroupId = groups[0]?.id ?? null;

  const memberRows = db
    .prepare("SELECT * FROM members ORDER BY is_admin DESC, name ASC")
    .all() as Array<Record<string, unknown>>;
  const members: Member[] = memberRows.map(mapMemberRow);

  const gmRows = primaryGroupId
    ? (db
        .prepare("SELECT group_id, member_id FROM group_members WHERE group_id = ?")
        .all(primaryGroupId) as Array<{ group_id: string; member_id: string }>)
    : [];
  const groupMembers: Record<string, string[]> = {};
  if (primaryGroupId) {
    groupMembers[primaryGroupId] = gmRows.map((r) => r.member_id);
  }

  const taskRows = primaryGroupId
    ? (db
        .prepare(
          "SELECT * FROM tasks WHERE group_id = ? ORDER BY is_major DESC, CASE WHEN status = 'done' THEN 1 ELSE 0 END ASC, COALESCE(due_date, '9999-12-31') ASC, created_at DESC"
        )
        .all(primaryGroupId) as Array<Record<string, unknown>>)
    : [];
  const tasks = taskRows.map(mapTask);

  const msgRows = primaryGroupId
    ? (db
        .prepare("SELECT * FROM messages WHERE group_id = ? ORDER BY created_at ASC")
        .all(primaryGroupId) as Array<Record<string, unknown>>)
    : [];
  const messages = msgRows.map(mapMessage);

  const inviteRows = primaryGroupId
    ? (db
        .prepare("SELECT * FROM group_invites WHERE group_id = ? ORDER BY created_at DESC")
        .all(primaryGroupId) as Array<Record<string, unknown>>)
    : [];
  const invites: GroupInvite[] = inviteRows.map((r) => ({
    id: String(r.id),
    groupId: String(r.group_id),
    identifier: String(r.identifier),
    role: String(r.role ?? "Member"),
    invitedById: r.invited_by_id ? String(r.invited_by_id) : null,
    createdAt: String(r.created_at),
  }));

  const aiConfiguredGroups: Record<string, boolean> = {};
  for (const g of groups) {
    aiConfiguredGroups[g.id] = Boolean(getGroupGeminiApiKey(g.id));
  }

  return {
    groups,
    members,
    groupMembers,
    tasks,
    messages,
    invites,
    aiConfiguredGroups,
  };
}

export function listGroupTasks(groupId: string): Task[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM tasks WHERE group_id = ? ORDER BY is_major DESC, created_at DESC")
    .all(groupId) as Array<Record<string, unknown>>;
  return rows.map(mapTask);
}

export function listGroupMessages(groupId: string, limit = 25): GroupMessage[] {
  const db = getDb();
  const rows = db
    .prepare(
      "SELECT * FROM (SELECT * FROM messages WHERE group_id = ? ORDER BY created_at DESC LIMIT ?) ORDER BY created_at ASC"
    )
    .all(groupId, limit) as Array<Record<string, unknown>>;
  return rows.map(mapMessage);
}

export function createTask(input: {
  groupId: string;
  title: string;
  notes?: string;
  isMajor?: boolean;
  kind?: TaskKind;
  branch?: string;
  status?: TaskStatus;
  assigneeId?: string | null;
  createdById?: string | null;
  dueDate?: string | null;
}): Task {
  const db = getDb();
  const id = `task-${crypto.randomUUID().slice(0, 8)}`;
  const nowIso = new Date().toISOString();
  const assigneeId =
    input.assigneeId && input.assigneeId.trim() ? input.assigneeId.trim() : null;
  const createdById =
    input.createdById && input.createdById.trim()
      ? input.createdById.trim()
      : null;
  const dueDate =
    input.dueDate && input.dueDate.trim() ? input.dueDate.trim() : null;

  db.prepare(`
    INSERT INTO tasks (
      id, group_id, title, notes, is_major, kind, branch, status, assignee_id, created_by_id, due_date, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.groupId,
    input.title.trim(),
    (input.notes ?? "").trim(),
    input.isMajor ? 1 : 0,
    input.kind ?? "feature",
    (input.branch ?? "").trim(),
    input.status ?? "todo",
    assigneeId,
    createdById,
    dueDate,
    nowIso,
    nowIso
  );
  const row = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as Record<
    string,
    unknown
  >;
  return mapTask(row);
}

export function updateTask(
  id: string,
  patch: Partial<{
    title: string;
    notes: string;
    isMajor: boolean;
    kind: TaskKind;
    branch: string;
    status: TaskStatus;
    assigneeId: string | null;
    dueDate: string | null;
    groupId: string;
  }>
): Task | null {
  const db = getDb();
  const existing = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) return null;

  const current = mapTask(existing);
  const nowIso = new Date().toISOString();
  const nextAssignee =
    patch.assigneeId !== undefined
      ? patch.assigneeId && patch.assigneeId.trim()
        ? patch.assigneeId.trim()
        : null
      : current.assigneeId;

  db.prepare(`
    UPDATE tasks
    SET title = ?, notes = ?, is_major = ?, kind = ?, branch = ?, status = ?, assignee_id = ?, due_date = ?, group_id = ?, updated_at = ?
    WHERE id = ?
  `).run(
    patch.title !== undefined ? patch.title.trim() : current.title,
    patch.notes !== undefined ? patch.notes.trim() : current.notes,
    patch.isMajor !== undefined ? (patch.isMajor ? 1 : 0) : current.isMajor ? 1 : 0,
    patch.kind !== undefined ? patch.kind : current.kind,
    patch.branch !== undefined ? patch.branch.trim() : current.branch,
    patch.status !== undefined ? patch.status : current.status,
    nextAssignee,
    patch.dueDate !== undefined ? patch.dueDate : current.dueDate,
    patch.groupId !== undefined ? patch.groupId : current.groupId,
    nowIso,
    id
  );

  const updated = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as Record<
    string,
    unknown
  >;
  return mapTask(updated);
}

export function deleteTask(id: string): boolean {
  const db = getDb();
  const res = db.prepare("DELETE FROM tasks WHERE id = ?").run(id);
  return Number(res.changes) > 0;
}

export function createGroup(input: {
  name: string;
  description?: string;
  color?: string;
  memberIds?: string[];
  createdById?: string | null;
}): { group: Group; memberIds: string[] } {
  const db = getDb();
  const baseSlug =
    input.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "group";

  let slug = baseSlug;
  let slugCounter = 2;
  while (db.prepare("SELECT 1 FROM groups WHERE slug = ?").get(slug)) {
    slug = `${baseSlug}-${slugCounter++}`;
  }

  let id = slug;
  let idCounter = 2;
  while (db.prepare("SELECT 1 FROM groups WHERE id = ?").get(id)) {
    id = `${slug}-${idCounter++}`;
  }
  const nowIso = new Date().toISOString();
  const inviteCode = crypto.randomUUID().slice(0, 8);
  db.prepare(
    "INSERT INTO groups (id, name, slug, description, color, invite_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run(
    id,
    input.name.trim(),
    slug,
    (input.description ?? "").trim(),
    input.color ?? "indigo",
    inviteCode,
    nowIso
  );

  const memberIds =
    input.memberIds && input.memberIds.length > 0
      ? Array.from(new Set(input.memberIds))
      : input.createdById
        ? [input.createdById]
        : [];
  const insertGm = db.prepare(
    "INSERT OR IGNORE INTO group_members (group_id, member_id) VALUES (?, ?)"
  );
  for (const mId of memberIds) {
    insertGm.run(id, mId);
  }

  return {
    group: {
      id,
      name: input.name.trim(),
      slug,
      description: (input.description ?? "").trim(),
      color: input.color ?? "indigo",
      inviteCode,
      createdAt: nowIso,
    },
    memberIds,
  };
}

export function findGroupByInviteCode(inviteCode: string): Group | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM groups WHERE invite_code = ? LIMIT 1")
    .get(inviteCode.trim()) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    description: String(row.description ?? ""),
    color: String(row.color ?? "indigo"),
    inviteCode: String(row.invite_code ?? ""),
    createdAt: String(row.created_at),
  };
}

export function regenerateGroupInvite(groupId: string): string | null {
  const db = getDb();
  const nextCode = crypto.randomUUID().slice(0, 8);
  const res = db
    .prepare("UPDATE groups SET invite_code = ? WHERE id = ?")
    .run(nextCode, groupId);
  return Number(res.changes) > 0 ? nextCode : null;
}

export function setGroupMembership(
  groupId: string,
  memberId: string,
  inGroup: boolean
): string[] {
  const db = getDb();
  if (inGroup) {
    db.prepare(
      "INSERT OR IGNORE INTO group_members (group_id, member_id) VALUES (?, ?)"
    ).run(groupId, memberId);
  } else {
    db.prepare(
      "DELETE FROM group_members WHERE group_id = ? AND member_id = ?"
    ).run(groupId, memberId);
  }
  const rows = db
    .prepare("SELECT member_id FROM group_members WHERE group_id = ?")
    .all(groupId) as Array<{ member_id: string }>;
  return rows.map((r) => r.member_id);
}

export function updateGroup(
  id: string,
  patch: { name?: string; description?: string }
): Group | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM groups WHERE id = ?").get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;

  const nextName =
    patch.name !== undefined && patch.name.trim()
      ? patch.name.trim()
      : String(row.name);
  const nextSlug =
    nextName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || String(row.slug);
  const nextDesc =
    patch.description !== undefined
      ? patch.description.trim()
      : String(row.description ?? "");

  db.prepare("UPDATE groups SET name = ?, slug = ?, description = ? WHERE id = ?").run(
    nextName,
    nextSlug,
    nextDesc,
    id
  );

  return {
    id: String(row.id),
    name: nextName,
    slug: nextSlug,
    description: nextDesc,
    color: String(row.color ?? "indigo"),
    inviteCode: String(row.invite_code ?? ""),
    createdAt: String(row.created_at),
  };
}

export function deleteGroup(id: string): boolean {
  const db = getDb();
  const res = db.prepare("DELETE FROM groups WHERE id = ?").run(id);
  db.prepare("DELETE FROM settings WHERE key IN (?, ?)").run(
    `gemini_api_key:${id}`,
    `gemini_model:${id}`
  );
  return Number(res.changes) > 0;
}

function mapMemberRow(r: Record<string, unknown>): Member {
  return {
    id: String(r.id),
    name: String(r.name),
    role: String(r.role ?? "Member"),
    email: r.email ? String(r.email) : null,
    initials: String(r.initials),
    color: String(r.color ?? "slate"),
    isAdmin: Boolean(r.is_admin),
  };
}

export function getPrimaryGroupId(): string | null {
  const db = getDb();
  const row = db
    .prepare("SELECT id FROM groups ORDER BY created_at ASC LIMIT 1")
    .get() as { id: string } | undefined;
  return row ? row.id : null;
}

export function getMemberById(id: string): Member | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM members WHERE id = ?").get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapMemberRow(row) : null;
}

export function isMemberAdmin(id?: string | null): boolean {
  if (!id || !id.trim()) return false;
  const db = getDb();
  const row = db
    .prepare("SELECT is_admin FROM members WHERE id = ?")
    .get(id.trim()) as { is_admin: number } | undefined;
  return Boolean(row?.is_admin);
}

export function hasMatchingMemberOrPendingInvite(input: {
  name: string;
  email?: string | null;
  groupId?: string;
}): boolean {
  const db = getDb();
  const cleanName = input.name.trim().toLowerCase();
  const cleanEmail = input.email?.trim().toLowerCase() || "";

  if (cleanEmail) {
    const existingByEmail = db
      .prepare(
        "SELECT 1 FROM members WHERE LOWER(email) = ? OR LOWER(name) = ? LIMIT 1"
      )
      .get(cleanEmail, cleanName);
    if (existingByEmail) return true;
  } else if (cleanName) {
    const existingByName = db
      .prepare("SELECT 1 FROM members WHERE LOWER(name) = ? LIMIT 1")
      .get(cleanName);
    if (existingByName) return true;
  }

  const targetGroupId = input.groupId ?? getPrimaryGroupId();
  const candidates = [cleanEmail, cleanName].filter(Boolean);
  for (const ident of candidates) {
    const inv = targetGroupId
      ? db
          .prepare(
            "SELECT 1 FROM group_invites WHERE group_id = ? AND LOWER(identifier) = ? LIMIT 1"
          )
          .get(targetGroupId, ident)
      : db
          .prepare(
            "SELECT 1 FROM group_invites WHERE LOWER(identifier) = ? LIMIT 1"
          )
          .get(ident);
    if (inv) return true;
  }
  return false;
}

export function updateMember(
  id: string,
  patch: { name?: string; role?: string; email?: string | null }
): Member | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM members WHERE id = ?").get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;

  const current = mapMemberRow(row);
  const nextName =
    patch.name !== undefined && patch.name.trim()
      ? patch.name.trim()
      : current.name;
  const parts = nextName.split(/\s+/).filter(Boolean);
  const nextInitials =
    parts.length >= 2
      ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
      : nextName.slice(0, 2).toUpperCase();
  const nextRole =
    patch.role !== undefined && patch.role.trim()
      ? patch.role.trim()
      : current.role;
  const nextEmail =
    patch.email !== undefined
      ? patch.email?.trim().toLowerCase() || null
      : current.email ?? null;

  db.prepare(
    "UPDATE members SET name = ?, role = ?, email = ?, initials = ? WHERE id = ?"
  ).run(nextName, nextRole, nextEmail, nextInitials, id);

  return {
    ...current,
    name: nextName,
    role: nextRole,
    email: nextEmail,
    initials: nextInitials,
  };
}

export function claimPendingInvitesForMember(
  memberId: string,
  identifiers: Array<string | null | undefined>
): string[] {
  const db = getDb();
  const normalized = Array.from(
    new Set(
      identifiers
        .map((v) => v?.trim().toLowerCase())
        .filter((v): v is string => Boolean(v))
    )
  );
  if (normalized.length === 0) return [];

  const joinedGroupIds: string[] = [];
  const findStmt = db.prepare(
    "SELECT id, group_id FROM group_invites WHERE LOWER(identifier) = ?"
  );
  const addGm = db.prepare(
    "INSERT OR IGNORE INTO group_members (group_id, member_id) VALUES (?, ?)"
  );
  const delInv = db.prepare("DELETE FROM group_invites WHERE id = ?");

  for (const ident of normalized) {
    const matches = findStmt.all(ident) as Array<{
      id: string;
      group_id: string;
    }>;
    for (const m of matches) {
      addGm.run(m.group_id, memberId);
      delInv.run(m.id);
      joinedGroupIds.push(m.group_id);
    }
  }
  return Array.from(new Set(joinedGroupIds));
}

export function createMember(input: {
  name: string;
  role?: string;
  email?: string | null;
  groupId?: string;
}): { member: Member; existing: boolean; joinedGroupIds: string[] } {
  const db = getDb();
  const cleanName = input.name.trim();
  const cleanEmail = input.email?.trim().toLowerCase() || null;

  let existingRow: Record<string, unknown> | undefined;
  if (cleanEmail) {
    existingRow = db
      .prepare(
        "SELECT * FROM members WHERE LOWER(email) = LOWER(?) OR LOWER(name) = LOWER(?) LIMIT 1"
      )
      .get(cleanEmail, cleanName) as Record<string, unknown> | undefined;
  } else {
    existingRow = db
      .prepare("SELECT * FROM members WHERE LOWER(name) = LOWER(?) LIMIT 1")
      .get(cleanName) as Record<string, unknown> | undefined;
  }

  const targetGroupId = input.groupId ?? getPrimaryGroupId() ?? undefined;

  if (existingRow) {
    const existingMember = mapMemberRow(existingRow);
    if (cleanEmail && !existingMember.email) {
      db.prepare("UPDATE members SET email = ? WHERE id = ?").run(
        cleanEmail,
        existingMember.id
      );
      existingMember.email = cleanEmail;
    }
    const joinedGroupIds: string[] = [];
    if (targetGroupId) {
      db.prepare(
        "INSERT OR IGNORE INTO group_members (group_id, member_id) VALUES (?, ?)"
      ).run(targetGroupId, existingMember.id);
      joinedGroupIds.push(targetGroupId);
    }
    const claimed = claimPendingInvitesForMember(existingMember.id, [
      existingMember.email,
      existingMember.name,
      cleanEmail,
      cleanName,
    ]);
    for (const gid of claimed) {
      if (!joinedGroupIds.includes(gid)) joinedGroupIds.push(gid);
    }
    return { member: existingMember, existing: true, joinedGroupIds };
  }

  const id =
    (cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "user") +
    "-" +
    crypto.randomUUID().slice(0, 4);
  const parts = cleanName.split(/\s+/).filter(Boolean);
  const initials =
    parts.length >= 2
      ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
      : cleanName.slice(0, 2).toUpperCase();
  const palette = [
    "indigo",
    "emerald",
    "rose",
    "amber",
    "sky",
    "violet",
    "teal",
    "orange",
  ];
  const existingColors = db
    .prepare("SELECT color FROM members")
    .all() as Array<{ color: string }>;
  const counts = new Map<string, number>();
  for (const c of palette) counts.set(c, 0);
  for (const row of existingColors) {
    counts.set(row.color, (counts.get(row.color) ?? 0) + 1);
  }
  const color =
    palette.reduce((best, curr) =>
      (counts.get(curr) ?? 0) < (counts.get(best) ?? 0) ? curr : best
    ) ?? palette[0];

  db.prepare(
    "INSERT INTO members (id, name, role, email, initials, color, is_admin) VALUES (?, ?, ?, ?, ?, ?, 0)"
  ).run(
    id,
    cleanName,
    (input.role ?? "Member").trim() || "Member",
    cleanEmail,
    initials,
    color
  );

  const joinedGroupIds: string[] = [];
  if (targetGroupId) {
    db.prepare(
      "INSERT OR IGNORE INTO group_members (group_id, member_id) VALUES (?, ?)"
    ).run(targetGroupId, id);
    joinedGroupIds.push(targetGroupId);
  }
  const claimed = claimPendingInvitesForMember(id, [cleanEmail, cleanName]);
  for (const gid of claimed) {
    if (!joinedGroupIds.includes(gid)) joinedGroupIds.push(gid);
  }

  return {
    member: {
      id,
      name: cleanName,
      role: (input.role ?? "Member").trim() || "Member",
      email: cleanEmail,
      initials,
      color,
      isAdmin: false,
    },
    existing: false,
    joinedGroupIds,
  };
}

export function createEmailOrIdInvite(input: {
  groupId: string;
  identifier: string;
  role?: string;
  invitedById?: string | null;
}): {
  status: "added_existing" | "pending";
  invite?: GroupInvite;
  member?: Member;
  memberIds: string[];
} {
  const db = getDb();
  const cleanIdent = input.identifier.trim().replace(/^@/, "");
  const cleanLower = cleanIdent.toLowerCase();

  // Check if an existing member matches by email/ID or name
  const existingRow = db
    .prepare(
      "SELECT * FROM members WHERE LOWER(email) = ? OR LOWER(name) = ? OR LOWER(id) = ? LIMIT 1"
    )
    .get(cleanLower, cleanLower, cleanLower) as
    | Record<string, unknown>
    | undefined;

  if (existingRow) {
    const member = mapMemberRow(existingRow);
    const memberIds = setGroupMembership(input.groupId, member.id, true);
    return { status: "added_existing", member, memberIds };
  }

  const nowIso = new Date().toISOString();
  const id = `inv-${crypto.randomUUID().slice(0, 8)}`;
  const cleanRole = (input.role ?? "Member").trim() || "Member";

  db.prepare(
    `INSERT INTO group_invites (id, group_id, identifier, role, invited_by_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(group_id, identifier) DO UPDATE SET role = excluded.role`
  ).run(
    id,
    input.groupId,
    cleanLower,
    cleanRole,
    input.invitedById ?? null,
    nowIso
  );

  const row = db
    .prepare(
      "SELECT * FROM group_invites WHERE group_id = ? AND identifier = ? LIMIT 1"
    )
    .get(input.groupId, cleanLower) as Record<string, unknown>;

  const rows = db
    .prepare("SELECT member_id FROM group_members WHERE group_id = ?")
    .all(input.groupId) as Array<{ member_id: string }>;

  return {
    status: "pending",
    invite: {
      id: String(row.id),
      groupId: String(row.group_id),
      identifier: String(row.identifier),
      role: String(row.role ?? "Member"),
      invitedById: row.invited_by_id ? String(row.invited_by_id) : null,
      createdAt: String(row.created_at),
    },
    memberIds: rows.map((r) => r.member_id),
  };
}

export function cancelGroupInvite(inviteId: string): boolean {
  const db = getDb();
  const res = db.prepare("DELETE FROM group_invites WHERE id = ?").run(inviteId);
  return Number(res.changes) > 0;
}

export function deleteMember(id: string): boolean {
  const db = getDb();
  const row = db
    .prepare("SELECT is_admin FROM members WHERE id = ?")
    .get(id) as { is_admin: number } | undefined;
  if (!row || row.is_admin) return false;
  const res = db.prepare("DELETE FROM members WHERE id = ? AND is_admin = 0").run(id);
  return Number(res.changes) > 0;
}

export function createMessage(input: {
  groupId: string;
  authorId: string;
  authorName: string;
  authorType: "human" | "ai";
  content: string;
  relatedTaskId?: string | null;
  meta?: MessageMeta | null;
}): GroupMessage {
  const db = getDb();
  const id = `msg-${crypto.randomUUID().slice(0, 8)}`;
  const nowIso = new Date().toISOString();
  db.prepare(`
    INSERT INTO messages (
      id, group_id, author_id, author_name, author_type, content, related_task_id, meta, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.groupId,
    input.authorId,
    input.authorName,
    input.authorType,
    input.content.trim(),
    input.relatedTaskId ?? null,
    input.meta ? JSON.stringify(input.meta) : null,
    nowIso
  );
  const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as Record<
    string,
    unknown
  >;
  return mapMessage(row);
}

export function deleteMessage(id: string): boolean {
  const db = getDb();
  const res = db.prepare("DELETE FROM messages WHERE id = ?").run(id);
  return Number(res.changes) > 0;
}

export function clearGroupMessages(groupId: string): void {
  const db = getDb();
  db.prepare("DELETE FROM messages WHERE group_id = ?").run(groupId);
}
