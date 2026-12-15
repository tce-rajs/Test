import * as firestoreDb from "@/lib/firestore-db";
import * as sqliteDb from "@/lib/sqlite-db";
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

export { isFirebaseConfigured } from "@/lib/firestore-db";

function shouldUseFirestore(): boolean {
  return firestoreDb.isFirebaseConfigured();
}

export async function getSetting(key: string): Promise<string | null> {
  return shouldUseFirestore() ? firestoreDb.getSetting(key) : sqliteDb.getSetting(key);
}

export async function setSetting(key: string, value: string): Promise<void> {
  if (shouldUseFirestore()) {
    await firestoreDb.setSetting(key, value);
  } else {
    sqliteDb.setSetting(key, value);
  }
}

export async function getGroupGeminiApiKey(
  groupId: string
): Promise<string | null> {
  return shouldUseFirestore()
    ? firestoreDb.getGroupGeminiApiKey(groupId)
    : sqliteDb.getGroupGeminiApiKey(groupId);
}

export async function setGroupGeminiApiKey(
  groupId: string,
  apiKey: string
): Promise<void> {
  if (shouldUseFirestore()) {
    await firestoreDb.setGroupGeminiApiKey(groupId, apiKey);
  } else {
    sqliteDb.setGroupGeminiApiKey(groupId, apiKey);
  }
}

export async function getGroupGeminiModel(
  groupId: string
): Promise<string | null> {
  return shouldUseFirestore()
    ? firestoreDb.getGroupGeminiModel(groupId)
    : sqliteDb.getGroupGeminiModel(groupId);
}

export async function setGroupGeminiModel(
  groupId: string,
  model: string
): Promise<void> {
  if (shouldUseFirestore()) {
    await firestoreDb.setGroupGeminiModel(groupId, model);
  } else {
    sqliteDb.setGroupGeminiModel(groupId, model);
  }
}

export async function getWorkspaceSnapshot(): Promise<WorkspaceSnapshot> {
  return shouldUseFirestore()
    ? firestoreDb.getWorkspaceSnapshot()
    : sqliteDb.getWorkspaceSnapshot();
}

export async function listGroupMessages(
  groupId: string,
  limit = 25
): Promise<GroupMessage[]> {
  return shouldUseFirestore()
    ? firestoreDb.listGroupMessages(groupId, limit)
    : sqliteDb.listGroupMessages(groupId, limit);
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
  return shouldUseFirestore()
    ? firestoreDb.createTask(input)
    : sqliteDb.createTask(input);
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
  return shouldUseFirestore()
    ? firestoreDb.updateTask(id, patch)
    : sqliteDb.updateTask(id, patch);
}

export async function deleteTask(id: string): Promise<boolean> {
  return shouldUseFirestore() ? firestoreDb.deleteTask(id) : sqliteDb.deleteTask(id);
}

export async function findGroupByInviteCode(
  inviteCode: string
): Promise<Group | null> {
  return shouldUseFirestore()
    ? firestoreDb.findGroupByInviteCode(inviteCode)
    : sqliteDb.findGroupByInviteCode(inviteCode);
}

export async function regenerateGroupInvite(
  groupId: string
): Promise<string | null> {
  return shouldUseFirestore()
    ? firestoreDb.regenerateGroupInvite(groupId)
    : sqliteDb.regenerateGroupInvite(groupId);
}

export async function setGroupMembership(
  groupId: string,
  memberId: string,
  inGroup: boolean
): Promise<string[]> {
  return shouldUseFirestore()
    ? firestoreDb.setGroupMembership(groupId, memberId, inGroup)
    : sqliteDb.setGroupMembership(groupId, memberId, inGroup);
}

export async function updateGroup(
  id: string,
  patch: { name?: string; description?: string }
): Promise<Group | null> {
  return shouldUseFirestore()
    ? firestoreDb.updateGroup(id, patch)
    : sqliteDb.updateGroup(id, patch);
}

export async function getPrimaryGroupId(): Promise<string | null> {
  return shouldUseFirestore()
    ? firestoreDb.getPrimaryGroupId()
    : sqliteDb.getPrimaryGroupId();
}

export async function getMemberById(id: string): Promise<Member | null> {
  return shouldUseFirestore()
    ? firestoreDb.getMemberById(id)
    : sqliteDb.getMemberById(id);
}

export async function isMemberAdmin(id?: string | null): Promise<boolean> {
  return shouldUseFirestore()
    ? firestoreDb.isMemberAdmin(id)
    : sqliteDb.isMemberAdmin(id);
}

export async function hasMatchingMemberOrPendingInvite(input: {
  name: string;
  email?: string | null;
  groupId?: string;
}): Promise<boolean> {
  return shouldUseFirestore()
    ? firestoreDb.hasMatchingMemberOrPendingInvite(input)
    : sqliteDb.hasMatchingMemberOrPendingInvite(input);
}

export async function updateMember(
  id: string,
  patch: { name?: string; role?: string; email?: string | null }
): Promise<Member | null> {
  return shouldUseFirestore()
    ? firestoreDb.updateMember(id, patch)
    : sqliteDb.updateMember(id, patch);
}

export async function claimPendingInvitesForMember(
  memberId: string,
  identifiers: Array<string | null | undefined>
): Promise<string[]> {
  return shouldUseFirestore()
    ? firestoreDb.claimPendingInvitesForMember(memberId, identifiers)
    : sqliteDb.claimPendingInvitesForMember(memberId, identifiers);
}

export async function createMember(input: {
  name: string;
  role?: string;
  email?: string | null;
  groupId?: string;
}): Promise<{ member: Member; existing: boolean; joinedGroupIds: string[] }> {
  return shouldUseFirestore()
    ? firestoreDb.createMember(input)
    : sqliteDb.createMember(input);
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
  return shouldUseFirestore()
    ? firestoreDb.createEmailOrIdInvite(input)
    : sqliteDb.createEmailOrIdInvite(input);
}

export async function cancelGroupInvite(inviteId: string): Promise<boolean> {
  return shouldUseFirestore()
    ? firestoreDb.cancelGroupInvite(inviteId)
    : sqliteDb.cancelGroupInvite(inviteId);
}

export async function deleteMember(id: string): Promise<boolean> {
  return shouldUseFirestore()
    ? firestoreDb.deleteMember(id)
    : sqliteDb.deleteMember(id);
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
  return shouldUseFirestore()
    ? firestoreDb.createMessage(input)
    : sqliteDb.createMessage(input);
}

export async function deleteMessage(id: string): Promise<boolean> {
  return shouldUseFirestore()
    ? firestoreDb.deleteMessage(id)
    : sqliteDb.deleteMessage(id);
}

export async function clearGroupMessages(groupId: string): Promise<void> {
  if (shouldUseFirestore()) {
    await firestoreDb.clearGroupMessages(groupId);
  } else {
    sqliteDb.clearGroupMessages(groupId);
  }
}

export function resetDbHandle(): void {
  sqliteDb.resetDbHandle();
}
