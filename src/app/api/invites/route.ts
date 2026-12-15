import { NextResponse } from "next/server";
import {
  cancelGroupInvite,
  claimPendingInvitesForMember,
  createEmailOrIdInvite,
  createMember,
  findGroupByInviteCode,
  getWorkspaceSnapshot,
  hasMatchingMemberOrPendingInvite,
  isMemberAdmin,
  regenerateGroupInvite,
  setGroupMembership,
} from "@/lib/db";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      action?: "accept" | "regenerate" | "invite_identifier" | "cancel";
      actorId?: string | null;
      inviteCode?: string;
      inviteId?: string;
      groupId?: string;
      identifier?: string;
      invitedById?: string | null;
      memberId?: string;
      name?: string;
      email?: string;
      role?: string;
    };

    if (body.action === "regenerate") {
      if (!(await isMemberAdmin(body.actorId))) {
        return NextResponse.json(
          { error: "Only the team Admin can reset the invite link." },
          { status: 403 }
        );
      }
      if (!body.groupId) {
        return NextResponse.json(
          { error: "groupId is required" },
          { status: 400 }
        );
      }
      const inviteCode = await regenerateGroupInvite(body.groupId);
      if (!inviteCode) {
        return NextResponse.json({ error: "Group not found" }, { status: 404 });
      }
      return NextResponse.json({ groupId: body.groupId, inviteCode });
    }

    if (body.action === "invite_identifier") {
      if (!(await isMemberAdmin(body.actorId ?? body.invitedById))) {
        return NextResponse.json(
          { error: "Only the team Admin can invite users." },
          { status: 403 }
        );
      }
      if (!body.groupId || !body.identifier || !body.identifier.trim()) {
        return NextResponse.json(
          { error: "groupId and email/ID are required" },
          { status: 400 }
        );
      }
      const res = await createEmailOrIdInvite({
        groupId: body.groupId,
        identifier: body.identifier,
        role: body.role,
        invitedById: body.invitedById ?? body.actorId,
      });
      return NextResponse.json(res, { status: 201 });
    }

    if (body.action === "cancel") {
      if (!(await isMemberAdmin(body.actorId))) {
        return NextResponse.json(
          { error: "Only the team Admin can cancel invites." },
          { status: 403 }
        );
      }
      if (!body.inviteId) {
        return NextResponse.json(
          { error: "inviteId is required" },
          { status: 400 }
        );
      }
      const ok = await cancelGroupInvite(body.inviteId);
      return NextResponse.json({ ok });
    }

    const code = body.inviteCode?.trim();
    if (!code) {
      return NextResponse.json(
        { error: "inviteCode is required" },
        { status: 400 }
      );
    }

    const group = await findGroupByInviteCode(code);
    if (!group) {
      return NextResponse.json(
        { error: "Invite link is invalid or expired" },
        { status: 404 }
      );
    }

    const snapshot = await getWorkspaceSnapshot();
    let member = body.memberId
      ? snapshot.members.find((m) => m.id === body.memberId) ?? null
      : null;

    let joinedGroupIds: string[] = [];

    if (!member && body.name && body.name.trim()) {
      const canClaim = await hasMatchingMemberOrPendingInvite({
        name: body.name,
        email: body.email,
        groupId: group.id,
      });
      if (!canClaim && !(await isMemberAdmin(body.actorId))) {
        return NextResponse.json(
          {
            error:
              "Only the team Admin can add new users. Ask your Admin to invite your Gmail/ID first.",
          },
          { status: 403 }
        );
      }
      const created = await createMember({
        name: body.name,
        role: body.role,
        email: body.email,
        groupId: group.id,
      });
      member = created.member;
      joinedGroupIds = created.joinedGroupIds;
    }

    if (!member) {
      return NextResponse.json(
        { error: "Select a person or enter your name to join" },
        { status: 400 }
      );
    }

    const memberIds = await setGroupMembership(group.id, member.id, true);
    const claimed = await claimPendingInvitesForMember(member.id, [
      member.email,
      member.name,
      body.email,
    ]);
    joinedGroupIds = Array.from(
      new Set([group.id, ...joinedGroupIds, ...claimed])
    );

    return NextResponse.json({ group, member, memberIds, joinedGroupIds });
  } catch (err) {
    console.error("POST /api/invites failed:", err);
    return NextResponse.json(
      { error: "Failed to process invite" },
      { status: 500 }
    );
  }
}
