import { NextResponse } from "next/server";
import { createMember } from "@/lib/db";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      name?: string;
      role?: string;
      email?: string;
      groupId?: string;
    };
    if (!body.name || !body.name.trim()) {
      return NextResponse.json(
        { error: "Name is required" },
        { status: 400 }
      );
    }
    const result = createMember({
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
      { error: "Failed to sign in member" },
      { status: 500 }
    );
  }
}
