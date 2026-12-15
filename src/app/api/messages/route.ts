import { NextResponse } from "next/server";
import { generateGroupAiReply, shouldTriggerGroupAi } from "@/lib/ai-responder";
import { createMessage, getWorkspaceSnapshot } from "@/lib/db";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      groupId?: string;
      authorId?: string;
      content?: string;
      relatedTaskId?: string | null;
      askAi?: boolean;
    };

    if (!body.content || !body.content.trim()) {
      return NextResponse.json(
        { error: "Message content is required" },
        { status: 400 }
      );
    }

    const snapshot = await getWorkspaceSnapshot();
    const targetGroupId =
      body.groupId && snapshot.groups.some((g) => g.id === body.groupId)
        ? body.groupId
        : snapshot.groups[0]?.id;

    if (!targetGroupId) {
      return NextResponse.json(
        { error: "No group found. Create a group first." },
        { status: 400 }
      );
    }

    const author =
      snapshot.members.find((m) => m.id === body.authorId) ?? snapshot.members[0];

    const message = await createMessage({
      groupId: targetGroupId,
      authorId: author?.id ?? "you",
      authorName: author?.name ?? "You",
      authorType: "human",
      content: body.content,
      relatedTaskId: body.relatedTaskId ?? null,
    });

    let aiMessage = null;
    let createdTask = null;
    let updatedTask = null;
    let deletedTaskId = null;

    if (shouldTriggerGroupAi(body.content, body.askAi)) {
      const reply = await generateGroupAiReply({
        groupId: targetGroupId,
        rawMessage: body.content,
        authorId: author?.id ?? "you",
      });
      aiMessage = await createMessage({
        groupId: targetGroupId,
        authorId: "ai",
        authorName: "Dev AI",
        authorType: "ai",
        content: reply.content,
        relatedTaskId:
          reply.createdTask?.id ??
          reply.updatedTask?.id ??
          reply.meta.referencedTaskIds?.[0] ??
          body.relatedTaskId ??
          null,
        meta: reply.meta,
      });
      createdTask = reply.createdTask ?? null;
      updatedTask = reply.updatedTask ?? null;
      deletedTaskId = reply.deletedTaskId ?? null;
    }

    return NextResponse.json(
      { message, aiMessage, createdTask, updatedTask, deletedTaskId },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/messages failed:", err);
    return NextResponse.json(
      { error: "Failed to post message" },
      { status: 500 }
    );
  }
}
