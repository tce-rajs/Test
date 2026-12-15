import { NextResponse } from "next/server";
import { createMember, setGroupMembership } from "@/lib/db";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: groupId } = await context.params;
    const body = (await req.json()) as {
      memberId?: string;
      name?: string;
      role?: string;
    };

    if (body.memberId) {
      const memberIds = setGroupMembership(groupId, body.memberId, true);
      return NextResponse.json({ memberIds });
    }

    if (!body.name || !body.name.trim()) {
      return NextResponse.json(
        { error: "memberId or name is required" },
        { status: 400 }
      );
    }

    const created = createMember({
      name: body.name,
      role: body.role,
      groupId,
    });
    const memberIds = setGroupMembership(groupId, created.member.id, true);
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
    if (!memberId) {
      const body = (await req.json().catch(() => ({}))) as {
        memberId?: string;
      };
      memberId = body.memberId ?? null;
    }
    if (!memberId) {
      return NextResponse.json(
        { error: "memberId is required" },
        { status: 400 }
      );
    }
    const memberIds = setGroupMembership(groupId, memberId, false);
    return NextResponse.json({ memberIds });
  } catch (err) {
    console.error("DELETE /api/groups/[id]/members failed:", err);
    return NextResponse.json(
      { error: "Failed to remove group member" },
      { status: 500 }
    );
  }
}
