import { NextResponse } from "next/server";
import { isMemberAdmin, updateGroup } from "@/lib/db";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await req.json()) as {
      actorId?: string | null;
      name?: string;
      description?: string;
    };
    if (!(await isMemberAdmin(body.actorId))) {
      return NextResponse.json(
        { error: "Only the team Admin can update the group details." },
        { status: 403 }
      );
    }
    const group = await updateGroup(id, {
      name: body.name,
      description: body.description,
    });
    if (!group) {
      return NextResponse.json({ error: "Group not found" }, { status: 404 });
    }
    return NextResponse.json({ group });
  } catch (err) {
    console.error("PATCH /api/groups/[id] failed:", err);
    return NextResponse.json(
      { error: "Failed to update group" },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  return NextResponse.json(
    { error: "Single-group workspace: cannot delete the main group." },
    { status: 403 }
  );
}
