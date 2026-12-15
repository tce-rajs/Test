import { NextResponse } from "next/server";
import {
  createMember,
  getMemberById,
  isMemberAdmin,
  setGroupMembership,
} from "@/lib/db";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: groupId } = await context.params;
    const body = (await req.json()) as {
      actorId?: string | null;
      memberId?: string;
      name?: string;
      role?: string;
      email?: string | null;
    };

    if (!(await isMemberAdmin(body.actorId))) {
      return NextResponse.json(
        { error: "Only the team Admin can add or manage team members." },
        { status: 403 }
      );
    }

    if (body.memberId) {
      const memberIds = await setGroupMembership(groupId, body.memberId, true);
      return NextResponse.json({ memberIds });
    }

    if (!body.name || !body.name.trim()) {
      return NextResponse.json(
        { error: "memberId or name is required" },
        { status: 400 }
      );
    }

    const created = await createMember({
      name: body.name,
      role: body.role,
      email: body.email,
      groupId,
    });
    const memberIds = await setGroupMembership(groupId, created.member.id, true);
    return NextResponse.json({ member: created.member, memberIds });
  } catch (err) {
    console.error("POST /api/groups/[id]/members failed:", err);
    return NextResponse.json(
      { error: "Failed to add group member" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: groupId } = await context.params;
    const url = new URL(req.url);
    let memberId = url.searchParams.get("memberId");
    let actorId = url.searchParams.get("actorId");
    if (!memberId || !actorId) {
      const body = (await req.json().catch(() => ({}))) as {
        memberId?: string;
        actorId?: string | null;
      };
      memberId = memberId ?? body.memberId ?? null;
      actorId = actorId ?? body.actorId ?? null;
    }

    if (!(await isMemberAdmin(actorId))) {
      return NextResponse.json(
        { error: "Only the team Admin can remove team members." },
        { status: 403 }
      );
    }

    if (!memberId) {
      return NextResponse.json(
        { error: "memberId is required" },
        { status: 400 }
      );
    }

    const target = await getMemberById(memberId);
    if (target?.isAdmin) {
      return NextResponse.json(
        { error: "Cannot remove the team Admin." },
        { status: 400 }
      );
    }

    const memberIds = await setGroupMembership(groupId, memberId, false);
    return NextResponse.json({ memberIds });
  } catch (err) {
    console.error("DELETE /api/groups/[id]/members failed:", err);
    return NextResponse.json(
      { error: "Failed to remove group member" },
      { status: 500 }
    );
  }
}
