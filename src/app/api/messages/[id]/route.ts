import { NextResponse } from "next/server";
import { clearGroupMessages, deleteMessage } from "@/lib/db";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const url = new URL(req.url);
    if (id === "clear" && url.searchParams.get("groupId")) {
      await clearGroupMessages(url.searchParams.get("groupId")!);
      return NextResponse.json({ ok: true });
    }
    const deleted = await deleteMessage(id);
    if (!deleted) {
      return NextResponse.json({ error: "Message not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("DELETE /api/messages/[id] failed:", err);
    return NextResponse.json(
      { error: "Failed to delete message" },
      { status: 500 }
    );
  }
}
