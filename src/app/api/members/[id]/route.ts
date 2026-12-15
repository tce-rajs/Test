import { NextResponse } from "next/server";
import {
  deleteMember,
  getMemberById,
  isMemberAdmin,
  updateMember,
} from "@/lib/db";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await req.json()) as {
      actorId?: string | null;
      name?: string;
      role?: string;
      email?: string | null;
    };

    if (!(await isMemberAdmin(body.actorId))) {
      return NextResponse.json(
        { error: "Only the team Admin can update member profiles." },
        { status: 403 }
      );
    }

    const updated = await updateMember(id, {
      name: body.name,
      role: body.role,
      email: body.email,
    });
    if (!updated) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }
    return NextResponse.json({ member: updated });
  } catch (err) {
    console.error("PATCH /api/members/[id] failed:", err);
    return NextResponse.json(
      { error: "Failed to update user" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const url = new URL(req.url);
    let actorId = url.searchParams.get("actorId");
    if (!actorId) {
      const body = (await req.json().catch(() => ({}))) as {
        actorId?: string | null;
      };
      actorId = body.actorId ?? null;
    }

    if (!(await isMemberAdmin(actorId))) {
      return NextResponse.json(
        { error: "Only the team Admin can remove users." },
        { status: 403 }
      );
    }

    const target = await getMemberById(id);
    if (!target) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }
    if (target.isAdmin) {
      return NextResponse.json(
        { error: "Cannot remove the team Admin." },
        { status: 400 }
      );
    }

    const deleted = await deleteMember(id);
    if (!deleted) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("DELETE /api/members/[id] failed:", err);
    return NextResponse.json(
      { error: "Failed to remove user" },
      { status: 500 }
    );
  }
}
