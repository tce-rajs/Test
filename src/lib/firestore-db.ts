import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { INITIAL_GROUP, INITIAL_MEMBERS, INITIAL_TASKS } from "@/lib/seed-data";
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

const globalForFs = globalThis as unknown as {
  __devboardFirestore?: Firestore;
  __devboardSeeded?: boolean;
  __devboardCache?: { version: string; snapshot: WorkspaceSnapshot };
};

export function isFirebaseConfigured(): boolean {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()) return true;
  return Boolean(
    process.env.FIREBASE_PROJECT_ID?.trim() &&
      process.env.FIREBASE_CLIENT_EMAIL?.trim() &&
      process.env.FIREBASE_PRIVATE_KEY?.trim()
  );
}

function getCredentials() {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    const parsed = JSON.parse(rawJson) as {
      project_id: string;
      client_email: string;
      private_key: string;
    };
    return {
      projectId: parsed.project_id,
      clientEmail: parsed.client_email,
      privateKey: parsed.private_key.replace(/\\n/g, "\n"),
    };
  }
  return {
    projectId: process.env.FIREBASE_PROJECT_ID!.trim(),
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL!.trim(),
    privateKey: process.env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, "\n"),
  };
}

function getFs(): Firestore {
  if (!globalForFs.__devboardFirestore) {
    if (getApps().length === 0) {
      const creds = getCredentials();
      initializeApp({ credential: cert(creds) });
    }
    const db = getFirestore();
    db.settings({ ignoreUndefinedProperties: true });
    globalForFs.__devboardFirestore = db;
  }
  return globalForFs.__devboardFirestore;
}

async function bumpVersion(fs: Firestore): Promise<void> {
  const version = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  await fs
    .collection("meta")
    .doc("sync")
    .set({ version, updatedAt: new Date().toISOString() }, { merge: true });
  globalForFs.__devboardCache = undefined;
}

async function ensureSeeded(fs: Firestore): Promise<void> {
  if (globalForFs.__devboardSeeded) return;

  const markerRef = fs.collection("meta").doc("seeded");
  const markerSnap = await markerRef.get();
  if (markerSnap.exists) {
    globalForFs.__devboardSeeded = true;
    return;
  }

  const groupsSnap = await fs.collection("groups").limit(1).get();
  if (groupsSnap.empty) {
    const batch = fs.batch();

    batch.set(fs.collection("groups").doc(INITIAL_GROUP.id), {
      ...INITIAL_GROUP,
      inviteCode: crypto.randomUUID().slice(0, 8),
      createdAt: new Date().toISOString(),
      memberIds: INITIAL_MEMBERS.map((m) => m.id),
    });

    for (const member of INITIAL_MEMBERS) {
      batch.set(fs.collection("members").doc(member.id), member);
    }

    for (const task of INITIAL_TASKS) {
      batch.set(fs.collection("tasks").doc(task.id), task);
    }

    batch.set(markerRef, {
      seededAt: new Date().toISOString(),
      taskCount: INITIAL_TASKS.length,
    });
    batch.set(fs.collection("meta").doc("sync"), {
      version: `seed-${Date.now()}`,
      updatedAt: new Date().toISOString(),
    });
    await batch.commit();
  } else {
    await markerRef.set({ seededAt: new Date().toISOString() });
  }

  globalForFs.__devboardSeeded = true;
}

function sortTasks(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => {
    if (a.isMajor !== b.isMajor) return a.isMajor ? -1 : 1;
    if ((a.status === "done") !== (b.status === "done")) {
      return a.status === "done" ? 1 : -1;
    }
    const dueCmp = (a.dueDate ?? "9999-12-31").localeCompare(
      b.dueDate ?? "9999-12-31"
    );
    if (dueCmp !== 0) return dueCmp;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

function sortMembers(members: Member[]): Member[] {
  return [...members].sort((a, b) => {
    if (a.isAdmin !== b.isAdmin) return a.isAdmin ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

function mapGroupDoc(data: Record<string, unknown>, id: string): {
  group: Group;
  memberIds: string[];
} {
  const memberIds = Array.isArray(data.memberIds)
    ? data.memberIds.map(String)
    : [];
  return {
    group: {
      id,
      name: String(data.name ?? "Dev Team"),
      slug: String(data.slug ?? "dev"),
      description: String(data.description ?? ""),
      color: String(data.color ?? "indigo"),
      inviteCode: String(data.inviteCode ?? ""),
      createdAt: String(data.createdAt ?? new Date().toISOString()),
    },
    memberIds,
  };
}

function mapMemberDoc(data: Record<string, unknown>, id: string): Member {
  return {
    id,
    name: String(data.name ?? "User"),
    role: String(data.role ?? ""),
    email: data.email ? String(data.email) : null,
    initials: String(data.initials ?? "US"),
    color: String(data.color ?? "slate"),
    isAdmin: Boolean(data.isAdmin),
  };
}

function mapTaskDoc(data: Record<string, unknown>, id: string): Task {
  return {
    id,
    groupId: String(data.groupId ?? INITIAL_GROUP.id),
    title: String(data.title ?? ""),
    notes: String(data.notes ?? ""),
    isMajor: Boolean(data.isMajor),
    kind: (data.kind ? String(data.kind) : "feature") as TaskKind,
    branch: String(data.branch ?? ""),
    status: (data.status ? String(data.status) : "todo") as TaskStatus,
    assigneeId: data.assigneeId ? String(data.assigneeId) : null,
    createdById: data.createdById ? String(data.createdById) : null,
    dueDate: data.dueDate ? String(data.dueDate) : null,
    createdAt: String(data.createdAt ?? new Date().toISOString()),
    updatedAt: String(data.updatedAt ?? new Date().toISOString()),
  };
}

function mapMessageDoc(data: Record<string, unknown>, id: string): GroupMessage {
  return {
    id,
    groupId: String(data.groupId ?? INITIAL_GROUP.id),
    authorId: String(data.authorId ?? "you"),
    authorName: String(data.authorName ?? "Admin"),
    authorType: data.authorType === "ai" ? "ai" : "human",
    content: String(data.content ?? ""),
    relatedTaskId: data.relatedTaskId ? String(data.relatedTaskId) : null,
    meta: (data.meta as MessageMeta | null) ?? null,
    createdAt: String(data.createdAt ?? new Date().toISOString()),
  };
}

export async function getSetting(key: string): Promise<string | null> {
  const fs = getFs();
  await ensureSeeded(fs);
  const doc = await fs.collection("settings").doc(key).get();
  if (!doc.exists) return null;
  const val = doc.data()?.value;
  return typeof val === "string" ? val : null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  const fs = getFs();
  await ensureSeeded(fs);
  if (!value.trim()) {
    await fs.collection("settings").doc(key).delete();
  } else {
    await fs.collection("settings").doc(key).set({ value: value.trim() });
  }
  await bumpVersion(fs);
}

export async function getGroupGeminiApiKey(
  groupId: string
): Promise<string | null> {
  if (!groupId) return null;
  return getSetting(`gemini_api_key:${groupId}`);
}

export async function setGroupGeminiApiKey(
  groupId: string,
  apiKey: string
): Promise<void> {
  if (!groupId) return;
  await setSetting(`gemini_api_key:${groupId}`, apiKey);
}

export async function getGroupGeminiModel(
  groupId: string
): Promise<string | null> {
  if (!groupId) return null;
  return getSetting(`gemini_model:${groupId}`);
}

export async function setGroupGeminiModel(
  groupId: string,
  model: string
): Promise<void> {
  if (!groupId) return;
  await setSetting(`gemini_model:${groupId}`, model);
}

export async function getWorkspaceSnapshot(): Promise<WorkspaceSnapshot> {
  const fs = getFs();
  await ensureSeeded(fs);

  const syncDoc = await fs.collection("meta").doc("sync").get();
  const remoteVersion = String(syncDoc.data()?.version ?? "0");
  if (
    globalForFs.__devboardCache &&
    globalForFs.__devboardCache.version === remoteVersion
  ) {
    return globalForFs.__devboardCache.snapshot;
  }

  const [groupsSnap, membersSnap, tasksSnap, msgsSnap, invitesSnap, settingsSnap] =
    await Promise.all([
      fs.collection("groups").orderBy("createdAt", "asc").limit(1).get(),
      fs.collection("members").get(),
      fs.collection("tasks").get(),
      fs.collection("messages").orderBy("createdAt", "asc").get(),
      fs.collection("group_invites").orderBy("createdAt", "desc").get(),
      fs.collection("settings").get(),
    ]);

  const firstGroupDoc = groupsSnap.docs[0];
  const mappedGroup = firstGroupDoc
    ? mapGroupDoc(firstGroupDoc.data(), firstGroupDoc.id)
    : null;
  const groups: Group[] = mappedGroup ? [mappedGroup.group] : [];
  const primaryGroupId = groups[0]?.id ?? null;

  let members = sortMembers(
    membersSnap.docs.map((d) => mapMemberDoc(d.data(), d.id))
  );
  // Enforce strictly one Admin
  const admins = members.filter((m) => m.isAdmin);
  if (admins.length === 0) {
    const fallbackAdmin: Member = {
      id: "you",
      name: "Admin",
      role: "Admin",
      email: null,
      initials: "AD",
      color: "indigo",
      isAdmin: true,
    };
    await fs.collection("members").doc("you").set(fallbackAdmin);
    members = sortMembers([fallbackAdmin, ...members]);
  } else if (admins.length > 1) {
    const keepId = admins[0].id;
    const batch = fs.batch();
    for (const extra of admins.slice(1)) {
      batch.update(fs.collection("members").doc(extra.id), { isAdmin: false });
      extra.isAdmin = false;
    }
    await batch.commit();
    members = sortMembers(
      members.map((m) => ({ ...m, isAdmin: m.id === keepId }))
    );
  }

  const groupMembers: Record<string, string[]> = {};
  if (primaryGroupId) {
    const storedIds = mappedGroup?.memberIds ?? [];
    groupMembers[primaryGroupId] =
      storedIds.length > 0 ? storedIds : members.map((m) => m.id);
  }

  const tasks = sortTasks(
    tasksSnap.docs
      .map((d) => mapTaskDoc(d.data(), d.id))
      .filter((t) => !primaryGroupId || t.groupId === primaryGroupId)
  );

  const messages = msgsSnap.docs
    .map((d) => mapMessageDoc(d.data(), d.id))
    .filter((m) => !primaryGroupId || m.groupId === primaryGroupId);

  const invites: GroupInvite[] = invitesSnap.docs
    .map((d) => {
      const r = d.data();
      return {
        id: d.id,
        groupId: String(r.groupId ?? INITIAL_GROUP.id),
        identifier: String(r.identifier ?? ""),
        role: String(r.role ?? ""),
        invitedById: r.invitedById ? String(r.invitedById) : null,
        createdAt: String(r.createdAt ?? new Date().toISOString()),
      };
    })
    .filter((inv) => !primaryGroupId || inv.groupId === primaryGroupId);

  const keySet = new Set<string>();
  for (const doc of settingsSnap.docs) {
    if (doc.id.startsWith("gemini_api_key:") && doc.data()?.value) {
      keySet.add(doc.id.slice("gemini_api_key:".length));
    }
  }
  const aiConfiguredGroups: Record<string, boolean> = {};
  for (const g of groups) {
    aiConfiguredGroups[g.id] = keySet.has(g.id);
  }

  const snapshot: WorkspaceSnapshot = {
    groups,
    members,
    groupMembers,
    tasks,
    messages,
    invites,
    aiConfiguredGroups,
  };
  globalForFs.__devboardCache = { version: remoteVersion, snapshot };
  return snapshot;
}

export async function listGroupMessages(
  groupId: string,
  limit = 25
): Promise<GroupMessage[]> {
  const snap = await getWorkspaceSnapshot();
  return snap.messages.filter((m) => m.groupId === groupId).slice(-limit);
}

export async function createTask(input: {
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
}): Promise<Task> {
  const fs = getFs();
  await ensureSeeded(fs);
  const id = `task-${crypto.randomUUID().slice(0, 8)}`;
  const nowIso = new Date().toISOString();
  const task: Task = {
    id,
    groupId: input.groupId,
    title: input.title.trim(),
    notes: (input.notes ?? "").trim(),
    isMajor: Boolean(input.isMajor),
    kind: input.kind ?? "feature",
    branch: (input.branch ?? "").trim(),
    status: input.status ?? "todo",
    assigneeId:
      input.assigneeId && input.assigneeId.trim()
        ? input.assigneeId.trim()
        : null,
    createdById:
      input.createdById && input.createdById.trim()
        ? input.createdById.trim()
        : null,
    dueDate:
      input.dueDate && input.dueDate.trim() ? input.dueDate.trim() : null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await fs.collection("tasks").doc(id).set(task);
  await bumpVersion(fs);
  return task;
}

export async function updateTask(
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
): Promise<Task | null> {
  const fs = getFs();
  await ensureSeeded(fs);
  const ref = fs.collection("tasks").doc(id);
  const doc = await ref.get();
  if (!doc.exists) return null;

  const current = mapTaskDoc(doc.data()!, doc.id);
  const nextAssignee =
    patch.assigneeId !== undefined
      ? patch.assigneeId && patch.assigneeId.trim()
        ? patch.assigneeId.trim()
        : null
      : current.assigneeId;

  const updated: Task = {
    ...current,
    title: patch.title !== undefined ? patch.title.trim() : current.title,
    notes: patch.notes !== undefined ? patch.notes.trim() : current.notes,
    isMajor: patch.isMajor !== undefined ? Boolean(patch.isMajor) : current.isMajor,
    kind: patch.kind !== undefined ? patch.kind : current.kind,
    branch: patch.branch !== undefined ? patch.branch.trim() : current.branch,
    status: patch.status !== undefined ? patch.status : current.status,
    assigneeId: nextAssignee,
    dueDate: patch.dueDate !== undefined ? patch.dueDate : current.dueDate,
    groupId: patch.groupId !== undefined ? patch.groupId : current.groupId,
    updatedAt: new Date().toISOString(),
  };

  await ref.set(updated);
  await bumpVersion(fs);
  return updated;
}

export async function deleteTask(id: string): Promise<boolean> {
  const fs = getFs();
  await ensureSeeded(fs);
  const ref = fs.collection("tasks").doc(id);
  const doc = await ref.get();
  if (!doc.exists) return false;
  await ref.delete();
  await bumpVersion(fs);
  return true;
}

export async function findGroupByInviteCode(
  inviteCode: string
): Promise<Group | null> {
  const snap = await getWorkspaceSnapshot();
  const code = inviteCode.trim();
  return snap.groups.find((g) => g.inviteCode === code) ?? null;
}

export async function regenerateGroupInvite(
  groupId: string
): Promise<string | null> {
  const fs = getFs();
  await ensureSeeded(fs);
  const ref = fs.collection("groups").doc(groupId);
  const doc = await ref.get();
  if (!doc.exists) return null;
  const nextCode = crypto.randomUUID().slice(0, 8);
  await ref.update({ inviteCode: nextCode });
  await bumpVersion(fs);
  return nextCode;
}

export async function setGroupMembership(
  groupId: string,
  memberId: string,
  inGroup: boolean
): Promise<string[]> {
  const fs = getFs();
  await ensureSeeded(fs);
  const ref = fs.collection("groups").doc(groupId);
  const doc = await ref.get();
  if (!doc.exists) return [];
  const data = doc.data()!;
  const current = Array.isArray(data.memberIds)
    ? data.memberIds.map(String)
    : [];
  const next = inGroup
    ? Array.from(new Set([...current, memberId]))
    : current.filter((id) => id !== memberId);
  await ref.update({ memberIds: next });
  await bumpVersion(fs);
  return next;
}

export async function updateGroup(
  id: string,
  patch: { name?: string; description?: string }
): Promise<Group | null> {
  const fs = getFs();
  await ensureSeeded(fs);
  const ref = fs.collection("groups").doc(id);
  const doc = await ref.get();
  if (!doc.exists) return null;

  const { group } = mapGroupDoc(doc.data()!, doc.id);
  const nextName =
    patch.name !== undefined && patch.name.trim()
      ? patch.name.trim()
      : group.name;
  const nextSlug =
    nextName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || group.slug;
  const nextDesc =
    patch.description !== undefined
      ? patch.description.trim()
      : group.description;

  await ref.update({ name: nextName, slug: nextSlug, description: nextDesc });
  await bumpVersion(fs);
  return { ...group, name: nextName, slug: nextSlug, description: nextDesc };
}

export async function getPrimaryGroupId(): Promise<string | null> {
  const snap = await getWorkspaceSnapshot();
  return snap.groups[0]?.id ?? null;
}

export async function getMemberById(id: string): Promise<Member | null> {
  const fs = getFs();
  await ensureSeeded(fs);
  const doc = await fs.collection("members").doc(id).get();
  return doc.exists ? mapMemberDoc(doc.data()!, doc.id) : null;
}

export async function isMemberAdmin(id?: string | null): Promise<boolean> {
  if (!id || !id.trim()) return false;
  const member = await getMemberById(id.trim());
  return Boolean(member?.isAdmin);
}

export async function hasMatchingMemberOrPendingInvite(input: {
  name: string;
  email?: string | null;
  groupId?: string;
}): Promise<boolean> {
  const snap = await getWorkspaceSnapshot();
  const cleanName = input.name.trim().toLowerCase();
  const cleanEmail = input.email?.trim().toLowerCase() || "";

  const memberMatch = snap.members.some((m) => {
    const mName = m.name.toLowerCase();
    const mEmail = (m.email ?? "").toLowerCase();
    if (cleanEmail && (mEmail === cleanEmail || mName === cleanName)) return true;
    return Boolean(cleanName && mName === cleanName);
  });
  if (memberMatch) return true;

  const targetGroupId = input.groupId ?? snap.groups[0]?.id;
  const candidates = [cleanEmail, cleanName].filter(Boolean);
  return snap.invites.some(
    (inv) =>
      (!targetGroupId || inv.groupId === targetGroupId) &&
      candidates.includes(inv.identifier.toLowerCase())
  );
}

export async function updateMember(
  id: string,
  patch: { name?: string; role?: string; email?: string | null }
): Promise<Member | null> {
  const fs = getFs();
  await ensureSeeded(fs);
  const ref = fs.collection("members").doc(id);
  const doc = await ref.get();
  if (!doc.exists) return null;

  const current = mapMemberDoc(doc.data()!, doc.id);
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
    patch.role !== undefined ? patch.role.trim() : current.role;
  const nextEmail =
    patch.email !== undefined
      ? patch.email?.trim().toLowerCase() || null
      : current.email ?? null;

  const updated: Member = {
    ...current,
    name: nextName,
    role: nextRole,
    email: nextEmail,
    initials: nextInitials,
  };
  await ref.set(updated);
  await bumpVersion(fs);
  return updated;
}

export async function claimPendingInvitesForMember(
  memberId: string,
  identifiers: Array<string | null | undefined>
): Promise<string[]> {
  const fs = getFs();
  await ensureSeeded(fs);
  const normalized = Array.from(
    new Set(
      identifiers
        .map((v) => v?.trim().toLowerCase())
        .filter((v): v is string => Boolean(v))
    )
  );
  if (normalized.length === 0) return [];

  const invSnap = await fs.collection("group_invites").get();
  const joinedGroupIds: string[] = [];
  for (const doc of invSnap.docs) {
    const r = doc.data();
    const ident = String(r.identifier ?? "").toLowerCase();
    const groupId = String(r.groupId ?? INITIAL_GROUP.id);
    if (normalized.includes(ident)) {
      await setGroupMembership(groupId, memberId, true);
      await doc.ref.delete();
      joinedGroupIds.push(groupId);
    }
  }
  if (joinedGroupIds.length > 0) await bumpVersion(fs);
  return Array.from(new Set(joinedGroupIds));
}

export async function createMember(input: {
  name: string;
  role?: string;
  email?: string | null;
  groupId?: string;
}): Promise<{ member: Member; existing: boolean; joinedGroupIds: string[] }> {
  const fs = getFs();
  await ensureSeeded(fs);
  const snap = await getWorkspaceSnapshot();

  const cleanName = input.name.trim();
  const cleanEmail = input.email?.trim().toLowerCase() || null;
  const existingMember = snap.members.find((m) => {
    const mName = m.name.toLowerCase();
    const mEmail = (m.email ?? "").toLowerCase();
    if (cleanEmail && (mEmail === cleanEmail || mName === cleanName.toLowerCase())) {
      return true;
    }
    return mName === cleanName.toLowerCase();
  });

  const targetGroupId = input.groupId ?? snap.groups[0]?.id;

  if (existingMember) {
    if (cleanEmail && !existingMember.email) {
      await fs
        .collection("members")
        .doc(existingMember.id)
        .update({ email: cleanEmail });
      existingMember.email = cleanEmail;
    }
    const joinedGroupIds: string[] = [];
    if (targetGroupId) {
      await setGroupMembership(targetGroupId, existingMember.id, true);
      joinedGroupIds.push(targetGroupId);
    }
    const claimed = await claimPendingInvitesForMember(existingMember.id, [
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
  const counts = new Map<string, number>();
  for (const c of palette) counts.set(c, 0);
  for (const m of snap.members) {
    counts.set(m.color, (counts.get(m.color) ?? 0) + 1);
  }
  const color =
    palette.reduce((best, curr) =>
      (counts.get(curr) ?? 0) < (counts.get(best) ?? 0) ? curr : best
    ) ?? palette[0];

  const cleanRole = (input.role ?? "").trim();
  const member: Member = {
    id,
    name: cleanName,
    role: cleanRole,
    email: cleanEmail,
    initials,
    color,
    isAdmin: false,
  };

  await fs.collection("members").doc(id).set(member);

  const joinedGroupIds: string[] = [];
  if (targetGroupId) {
    await setGroupMembership(targetGroupId, id, true);
    joinedGroupIds.push(targetGroupId);
  }
  const claimed = await claimPendingInvitesForMember(id, [
    cleanEmail,
    cleanName,
  ]);
  for (const gid of claimed) {
    if (!joinedGroupIds.includes(gid)) joinedGroupIds.push(gid);
  }
  await bumpVersion(fs);

  return { member, existing: false, joinedGroupIds };
}

export async function createEmailOrIdInvite(input: {
  groupId: string;
  identifier: string;
  role?: string;
  invitedById?: string | null;
}): Promise<{
  status: "added_existing" | "pending";
  invite?: GroupInvite;
  member?: Member;
  memberIds: string[];
}> {
  const fs = getFs();
  await ensureSeeded(fs);
  const snap = await getWorkspaceSnapshot();

  const cleanIdent = input.identifier.trim().replace(/^@/, "");
  const cleanLower = cleanIdent.toLowerCase();

  const existing = snap.members.find(
    (m) =>
      (m.email ?? "").toLowerCase() === cleanLower ||
      m.name.toLowerCase() === cleanLower ||
      m.id.toLowerCase() === cleanLower
  );

  if (existing) {
    const memberIds = await setGroupMembership(
      input.groupId,
      existing.id,
      true
    );
    return { status: "added_existing", member: existing, memberIds };
  }

  const nowIso = new Date().toISOString();
  const cleanRole = (input.role ?? "").trim();
  const existingInv = snap.invites.find(
    (i) =>
      i.groupId === input.groupId && i.identifier.toLowerCase() === cleanLower
  );
  const id = existingInv?.id ?? `inv-${crypto.randomUUID().slice(0, 8)}`;
  const invite: GroupInvite = {
    id,
    groupId: input.groupId,
    identifier: cleanLower,
    role: cleanRole,
    invitedById: input.invitedById ?? null,
    createdAt: existingInv?.createdAt ?? nowIso,
  };

  await fs.collection("group_invites").doc(id).set(invite);
  await bumpVersion(fs);
  return {
    status: "pending",
    invite,
    memberIds: snap.groupMembers[input.groupId] ?? [],
  };
}

export async function cancelGroupInvite(inviteId: string): Promise<boolean> {
  const fs = getFs();
  await ensureSeeded(fs);
  const ref = fs.collection("group_invites").doc(inviteId);
  const doc = await ref.get();
  if (!doc.exists) return false;
  await ref.delete();
  await bumpVersion(fs);
  return true;
}

export async function deleteMember(id: string): Promise<boolean> {
  const fs = getFs();
  await ensureSeeded(fs);
  const ref = fs.collection("members").doc(id);
  const doc = await ref.get();
  if (!doc.exists) return false;
  if (doc.data()?.isAdmin) return false;

  await ref.delete();
  const primaryGroupId = await getPrimaryGroupId();
  if (primaryGroupId) {
    await setGroupMembership(primaryGroupId, id, false);
  }
  const tasksSnap = await fs
    .collection("tasks")
    .where("assigneeId", "==", id)
    .get();
  if (!tasksSnap.empty) {
    const batch = fs.batch();
    for (const t of tasksSnap.docs) {
      batch.update(t.ref, { assigneeId: null });
    }
    await batch.commit();
  }
  await bumpVersion(fs);
  return true;
}

export async function createMessage(input: {
  groupId: string;
  authorId: string;
  authorName: string;
  authorType: "human" | "ai";
  content: string;
  relatedTaskId?: string | null;
  meta?: MessageMeta | null;
}): Promise<GroupMessage> {
  const fs = getFs();
  await ensureSeeded(fs);
  const id = `msg-${crypto.randomUUID().slice(0, 8)}`;
  const message: GroupMessage = {
    id,
    groupId: input.groupId,
    authorId: input.authorId,
    authorName: input.authorName,
    authorType: input.authorType,
    content: input.content.trim(),
    relatedTaskId: input.relatedTaskId ?? null,
    meta: input.meta ?? null,
    createdAt: new Date().toISOString(),
  };

  await fs.collection("messages").doc(id).set(message);
  await bumpVersion(fs);
  return message;
}

export async function deleteMessage(id: string): Promise<boolean> {
  const fs = getFs();
  await ensureSeeded(fs);
  const ref = fs.collection("messages").doc(id);
  const doc = await ref.get();
  if (!doc.exists) return false;
  await ref.delete();
  await bumpVersion(fs);
  return true;
}

export async function clearGroupMessages(groupId: string): Promise<void> {
  const fs = getFs();
  await ensureSeeded(fs);
  const snap = await fs
    .collection("messages")
    .where("groupId", "==", groupId)
    .get();
  if (snap.empty) return;
  const batch = fs.batch();
  for (const doc of snap.docs) {
    batch.delete(doc.ref);
  }
  await batch.commit();
  await bumpVersion(fs);
}
