import { NextResponse } from "next/server";
import { createTask, getWorkspaceSnapshot } from "@/lib/db";
import { parseQuickTaskInput } from "@/lib/task-parser";
import type { TaskKind, TaskStatus } from "@/types";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      quickInput?: string;
      groupId?: string;
      title?: string;
      notes?: string;
      isMajor?: boolean;
      kind?: TaskKind;
      branch?: string;
      status?: TaskStatus;
      assigneeId?: string | null;
      createdById?: string | null;
      dueDate?: string | null;
    };

    const snapshot = await getWorkspaceSnapshot();
    const resolveGroupId = (candidate?: string | null): string => {
      if (candidate && snapshot.groups.some((g) => g.id === candidate)) {
        return candidate;
      }
      return snapshot.groups[0]?.id || "dev-group";
    };
    const resolveMemberId = (candidate?: string | null): string | null => {
      if (candidate && snapshot.members.some((m) => m.id === candidate)) {
        return candidate;
      }
      return null;
    };

    if (body.quickInput && body.quickInput.trim()) {
      const parsed = parseQuickTaskInput(
        body.quickInput,
        snapshot.groups,
        snapshot.members
      );
      if (!parsed.title) {
        return NextResponse.json(
          { error: "Please enter a task title" },
          { status: 400 }
        );
      }
      const createdById = resolveMemberId(body.createdById);
      const task = await createTask({
        groupId: resolveGroupId(parsed.groupId ?? body.groupId),
        title: parsed.title,
        notes: body.notes ?? "",
        isMajor: body.isMajor ?? parsed.isMajor,
        kind:
          body.kind && body.kind !== "feature"
            ? body.kind
            : parsed.kind !== "feature"
              ? parsed.kind
              : body.kind ?? "feature",
        branch: body.branch?.trim() || parsed.branch,
        status: body.status ?? parsed.status,
        assigneeId:
          resolveMemberId(
            body.assigneeId !== undefined ? body.assigneeId : parsed.assigneeId
          ) ?? createdById,
        createdById,
        dueDate: body.dueDate !== undefined ? body.dueDate : parsed.dueDate,
      });
      return NextResponse.json({ task }, { status: 201 });
    }

    if (!body.title || !body.title.trim()) {
      return NextResponse.json(
        { error: "Task title is required" },
        { status: 400 }
      );
    }

    const createdById = resolveMemberId(body.createdById);
    const task = await createTask({
      groupId: resolveGroupId(body.groupId),
      title: body.title,
      notes: body.notes ?? "",
      isMajor: Boolean(body.isMajor),
      kind: body.kind ?? "feature",
      branch: body.branch ?? "",
      status: body.status ?? "todo",
      assigneeId: resolveMemberId(body.assigneeId) ?? createdById,
      createdById,
      dueDate: body.dueDate ?? null,
    });
    return NextResponse.json({ task }, { status: 201 });
  } catch (err) {
    console.error("POST /api/tasks failed:", err);
    return NextResponse.json(
      { error: "Failed to create task" },
      { status: 500 }
    );
  }
}
