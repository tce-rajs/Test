import { NextResponse } from "next/server";
import {
  createMember,
  hasMatchingMemberOrPendingInvite,
  isMemberAdmin,
} from "@/lib/db";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      name?: string;
      role?: string;
      email?: string;
      groupId?: string;
      actorId?: string | null;
    };
    if (!body.name || !body.name.trim()) {
      return NextResponse.json(
        { error: "Name is required" },
        { status: 400 }
      );
    }

    const canSelfJoin = await hasMatchingMemberOrPendingInvite({
      name: body.name,
      email: body.email,
      groupId: body.groupId,
    });
    const actorIsAdmin = await isMemberAdmin(body.actorId);

    if (!canSelfJoin && !actorIsAdmin) {
      return NextResponse.json(
        {
          error:
            "Only the team Admin can add new users. Pick your profile or sign in with your invited Gmail/ID.",
        },
        { status: 403 }
      );
    }

    const result = await createMember({
      name: body.name,
      role: body.role,
      email: body.email,
      groupId: body.groupId,
    });
    return NextResponse.json(
      {
        member: result.member,
        existing: result.existing,
        joinedGroupIds: result.joinedGroupIds,
      },
      { status: result.existing ? 200 : 201 }
    );
  } catch (err) {
    console.error("POST /api/members failed:", err);
    return NextResponse.json(
      { error: "Failed to add or sign in member" },
      { status: 500 }
    );
  }
}
