"use client";

import { useState } from "react";
import {
  Anchor,
  Check,
  Circle,
  GitBranch,
  MessageSquarePlus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  cn,
  formatShortDate,
  getMemberColorClasses,
  isDueToday,
  isOverdue,
} from "@/lib/utils";
import type { Group, Member, Task, TaskKind, TaskStatus } from "@/types";

interface TaskRowProps {
  task: Task;
  group?: Group;
  members: Member[];
  showGroupBadge: boolean;
  onUpdate: (
    taskId: string,
    patch: Partial<{
      isMajor: boolean;
      kind: TaskKind;
      branch: string;
      status: TaskStatus;
      assigneeId: string | null;
      notes: string;
    }>
  ) => void;
  onDelete: (taskId: string) => void;
  onAskAi: (task: Task) => void;
}

const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: "To Do",
  in_progress: "In Progress",
  blocked: "Blocked",
  done: "Done",
};

const KIND_LABELS: Record<TaskKind, string> = {
  feature: "Feature",
  bug: "Bug",
  hotfix: "Hotfix",
  qa: "QA",
  chore: "Chore",
};

const KIND_VARIANTS: Record<
  TaskKind,
  "default" | "major" | "blocked" | "ai" | "muted"
> = {
  feature: "default",
  bug: "blocked",
  hotfix: "major",
  qa: "ai",
  chore: "muted",
};

export function TaskRow({
  task,
  group,
  members,
  showGroupBadge,
  onUpdate,
  onDelete,
  onAskAi,
}: TaskRowProps) {
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState(task.notes);
  const [editingBranch, setEditingBranch] = useState(false);
  const [branchDraft, setBranchDraft] = useState(task.branch);

  const isDone = task.status === "done";
  const overdue = isOverdue(task.dueDate, task.status);
  const today = isDueToday(task.dueDate, task.status);
  const assignee = members.find((m) => m.id === task.assigneeId);
  const assigneeColors = getMemberColorClasses(assignee?.color);

  const saveNote = () => {
    setEditingNote(false);
    if (noteDraft.trim() !== task.notes) {
      onUpdate(task.id, { notes: noteDraft.trim() });
    }
  };

  return (
    <div
      className={cn(
        "group flex items-start gap-3 rounded-xl border px-3 py-2.5 transition-all",
        isDone
          ? "border-zinc-200/60 bg-zinc-50/60 opacity-70"
          : task.isMajor
            ? "border-amber-200/80 bg-white hover:border-amber-300"
            : "border-zinc-200/80 bg-white hover:border-zinc-300"
      )}
    >
      {/* Completion Toggle */}
      <button
        type="button"
        aria-label={isDone ? "Reopen task" : "Complete task"}
        onClick={() =>
          onUpdate(task.id, { status: isDone ? "todo" : "done" })
        }
        className={cn(
          "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors cursor-pointer",
          isDone
            ? "border-emerald-500 bg-emerald-500 text-white"
            : task.isMajor
              ? "border-amber-400 text-transparent hover:border-emerald-500 hover:bg-emerald-50"
              : "border-zinc-300 text-transparent hover:border-zinc-500"
        )}
      >
        {isDone ? (
          <Check className="h-3 w-3 stroke-[2.5]" />
        ) : (
          <Circle className="h-3 w-3" />
        )}
      </button>

      {/* Main Content */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "text-sm font-medium leading-snug",
              isDone ? "line-through text-zinc-400" : "text-zinc-900"
            )}
          >
            {task.title}
          </span>
          {task.isMajor && !isDone && (
            <Badge variant="major">
              <Anchor className="h-2.5 w-2.5" />
              P0
            </Badge>
          )}
          {task.kind !== "feature" && !isDone && (
            <Badge variant={KIND_VARIANTS[task.kind]}>
              {KIND_LABELS[task.kind]}
            </Badge>
          )}
          {task.status === "blocked" && (
            <Badge variant="blocked">Blocked</Badge>
          )}
          {task.status === "in_progress" && (
            <Badge variant="ai">In Progress</Badge>
          )}
        </div>

        {(task.notes || editingNote) && (
          <div className="mt-1">
            {editingNote ? (
              <input
                type="text"
                value={noteDraft}
                autoFocus
                onChange={(e) => setNoteDraft(e.target.value)}
                onBlur={saveNote}
                onKeyDown={(e) => {
                  if (e.key === "Enter") saveNote();
                  if (e.key === "Escape") {
                    setNoteDraft(task.notes);
                    setEditingNote(false);
                  }
                }}
                placeholder="Add blocker or quick note..."
                className="w-full rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs text-zinc-700 focus:border-zinc-400 focus:outline-none"
              />
            ) : (
              <p
                onClick={() => {
                  setNoteDraft(task.notes);
                  setEditingNote(true);
                }}
                className="cursor-text text-xs text-zinc-500 hover:text-zinc-700"
              >
                {task.notes}
              </p>
            )}
          </div>
        )}

        {/* Meta strip */}
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
          {showGroupBadge && group && (
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-medium text-zinc-600">
              #{group.slug}
            </span>
          )}

          {/* Inline Owner / Assignee Select */}
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5",
              assignee ? assigneeColors.pill : "border-zinc-200 bg-zinc-50"
            )}
          >
            {assignee && (
              <span
                className={cn(
                  "flex h-3.5 w-3.5 items-center justify-center rounded-full text-[8px] font-bold",
                  assigneeColors.avatar
                )}
              >
                {assignee.initials}
              </span>
            )}
            <select
              aria-label="Task owner"
              title="Change task owner"
              value={task.assigneeId ?? ""}
              onChange={(e) =>
                onUpdate(task.id, {
                  assigneeId: e.target.value ? e.target.value : null,
                })
              }
              className="bg-transparent text-[11px] font-medium focus:outline-none cursor-pointer"
            >
              <option value="">Unassigned</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </span>

          {task.dueDate && (
            <span
              className={cn(
                "font-medium",
                overdue
                  ? "text-rose-600"
                  : today
                    ? "text-amber-700"
                    : "text-zinc-500"
              )}
            >
              {overdue ? `Overdue (${formatShortDate(task.dueDate)})` : formatShortDate(task.dueDate)}
            </span>
          )}

          {!isDone && (
            <select
              aria-label="Task kind"
              title="Change task type"
              value={task.kind}
              onChange={(e) =>
                onUpdate(task.id, { kind: e.target.value as TaskKind })
              }
              className="rounded bg-transparent py-0.5 text-[11px] font-medium text-zinc-500 hover:bg-zinc-100 focus:outline-none cursor-pointer"
            >
              {(Object.keys(KIND_LABELS) as TaskKind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </select>
          )}

          {editingBranch ? (
            <span className="inline-flex items-center gap-1 rounded border border-zinc-300 bg-white px-1.5 py-0.5">
              <GitBranch className="h-2.5 w-2.5 text-zinc-400" />
              <input
                type="text"
                autoFocus
                value={branchDraft}
                onChange={(e) => setBranchDraft(e.target.value)}
                onBlur={() => {
                  setEditingBranch(false);
                  const clean = branchDraft.trim();
                  if (clean !== task.branch) {
                    onUpdate(task.id, { branch: clean });
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    setEditingBranch(false);
                    const clean = branchDraft.trim();
                    if (clean !== task.branch) {
                      onUpdate(task.id, { branch: clean });
                    }
                  }
                  if (e.key === "Escape") {
                    setBranchDraft(task.branch);
                    setEditingBranch(false);
                  }
                }}
                placeholder="fix/auth or #142"
                className="w-24 bg-transparent font-mono text-[10px] text-zinc-700 focus:outline-none"
              />
            </span>
          ) : task.branch ? (
            <button
              type="button"
              onClick={() => {
                setBranchDraft(task.branch);
                setEditingBranch(true);
              }}
              title="Edit branch or PR reference"
              className="inline-flex items-center gap-1 rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600 hover:border-zinc-300 hover:bg-zinc-100 cursor-pointer"
            >
              <GitBranch className="h-2.5 w-2.5 text-zinc-400" />
              {task.branch}
            </button>
          ) : (
            !isDone && (
              <button
                type="button"
                onClick={() => {
                  setBranchDraft("");
                  setEditingBranch(true);
                }}
                title="Attach branch or PR"
                className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 font-mono text-[10px] text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 cursor-pointer"
              >
                <GitBranch className="h-2.5 w-2.5" />
                +branch
              </button>
            )
          )}

          {!isDone && (
            <select
              aria-label="Task status"
              value={task.status}
              onChange={(e) =>
                onUpdate(task.id, { status: e.target.value as TaskStatus })
              }
              className="rounded bg-transparent py-0.5 text-[11px] text-zinc-500 hover:bg-zinc-100 focus:outline-none cursor-pointer"
            >
              {(Object.keys(STATUS_LABELS) as TaskStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Hover Quick Actions */}
      <div className="flex shrink-0 items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
        <button
          type="button"
          onClick={() => onUpdate(task.id, { isMajor: !task.isMajor })}
          title={task.isMajor ? "Unpin from Major" : "Pin as Major task"}
          className={cn(
            "rounded-md p-1.5 transition-colors cursor-pointer",
            task.isMajor
              ? "bg-amber-50 text-amber-600 hover:bg-amber-100"
              : "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
          )}
        >
          <Anchor className="h-3.5 w-3.5" />
        </button>

        {!task.notes && !editingNote && (
          <button
            type="button"
            onClick={() => {
              setNoteDraft("");
              setEditingNote(true);
            }}
            title="Add note"
            className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={() => onAskAi(task)}
          title="Ask @ai in group thread"
          className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600 cursor-pointer"
        >
          <Sparkles className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => onDelete(task.id)}
          title="Delete task"
          className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
