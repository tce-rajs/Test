"use client";

import {
  AlertTriangle,
  Anchor,
  CheckCircle2,
  Clock,
  GitBranch,
  Sparkles,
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

const KIND_BADGE: Record<
  TaskKind,
  { label: string; variant: "default" | "major" | "blocked" | "ai" | "muted" }
> = {
  feature: { label: "Feature", variant: "default" },
  bug: { label: "Bug", variant: "blocked" },
  hotfix: { label: "Hotfix", variant: "major" },
  qa: { label: "QA", variant: "ai" },
  chore: { label: "Chore", variant: "muted" },
};

interface MajorAnchorStripProps {
  majorTasks: Task[];
  groups: Group[];
  members: Member[];
  showGroupLabel: boolean;
  onStatusChange: (taskId: string, status: TaskStatus) => void;
  onAskAiAboutTask: (task: Task) => void;
}

export function MajorAnchorStrip({
  majorTasks,
  groups,
  members,
  showGroupLabel,
  onStatusChange,
  onAskAiAboutTask,
}: MajorAnchorStripProps) {
  if (majorTasks.length === 0) {
    return (
      <div className="flex items-center justify-between rounded-xl border border-emerald-200/70 bg-emerald-50/50 px-3.5 py-2 text-xs text-emerald-800">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          <span className="font-medium">No open P0 / major release items.</span>
          <span className="text-emerald-700/80">
            Tag any critical task with <code className="font-mono">!p0</code> or{" "}
            <code className="font-mono">!major</code> so it stays pinned here.
          </span>
        </div>
      </div>
    );
  }

  const overdueCount = majorTasks.filter((t) =>
    isOverdue(t.dueDate, t.status)
  ).length;
  const blockedCount = majorTasks.filter((t) => t.status === "blocked").length;

  return (
    <section
      aria-label="Major tasks radar"
      className="rounded-xl border border-amber-200/90 bg-gradient-to-b from-amber-50/75 to-white p-3 shadow-2xs"
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
            <Anchor className="h-3.5 w-3.5" />
          </span>
          <div>
            <h2 className="text-xs font-semibold tracking-tight text-zinc-900">
              P0 / Major Radar{" "}
              <span className="font-normal text-zinc-500">
                · {majorTasks.length} release-critical
              </span>
            </h2>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {overdueCount > 0 && (
            <Badge variant="blocked">{overdueCount} overdue</Badge>
          )}
          {blockedCount > 0 && (
            <Badge variant="blocked">{blockedCount} blocked</Badge>
          )}
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {majorTasks.map((task) => {
          const overdue = isOverdue(task.dueDate, task.status);
          const today = isDueToday(task.dueDate, task.status);
          const blocked = task.status === "blocked";
          const assignee = members.find((m) => m.id === task.assigneeId);
          const group = groups.find((g) => g.id === task.groupId);

          return (
            <div
              key={task.id}
              className={cn(
                "group flex items-start justify-between gap-2.5 rounded-lg border bg-white p-2.5 transition-colors",
                overdue || blocked
                  ? "border-rose-200/90 hover:border-rose-300"
                  : "border-amber-200/70 hover:border-amber-300"
              )}
            >
              <button
                type="button"
                onClick={() => onStatusChange(task.id, "done")}
                title="Mark major task done"
                className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border border-amber-400 text-transparent transition hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-600 cursor-pointer"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
              </button>

              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-1.5">
                  <p className="text-[13px] font-medium leading-snug text-zinc-900 line-clamp-2">
                    {task.title}
                  </p>
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {task.kind !== "feature" && (
                    <Badge variant={KIND_BADGE[task.kind].variant}>
                      {KIND_BADGE[task.kind].label}
                    </Badge>
                  )}
                  {task.branch && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600">
                      <GitBranch className="h-2.5 w-2.5 text-zinc-400" />
                      {task.branch}
                    </span>
                  )}
                  {blocked && (
                    <Badge variant="blocked">
                      <AlertTriangle className="h-2.5 w-2.5" />
                      Blocked
                    </Badge>
                  )}
                  {overdue && (
                    <Badge variant="blocked">
                      <Clock className="h-2.5 w-2.5" />
                      Overdue
                    </Badge>
                  )}
                  {!overdue && today && (
                    <Badge variant="major">
                      <Clock className="h-2.5 w-2.5" />
                      Due Today
                    </Badge>
                  )}
                  {!overdue && !today && task.dueDate && (
                    <Badge variant="muted">{formatShortDate(task.dueDate)}</Badge>
                  )}
                  {task.status === "in_progress" && (
                    <Badge variant="ai">In Progress</Badge>
                  )}
                  {showGroupLabel && group && (
                    <Badge variant="default">#{group.slug}</Badge>
                  )}
                  {assignee && (
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium",
                        getMemberColorClasses(assignee.color).pill
                      )}
                    >
                      <span
                        className={cn(
                          "h-1.5 w-1.5 rounded-full",
                          getMemberColorClasses(assignee.color).dot
                        )}
                      />
                      {assignee.name}
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onAskAiAboutTask(task)}
                title="Ask @ai about this task in group thread"
                className="shrink-0 rounded-md p-1 text-zinc-400 opacity-70 transition hover:bg-indigo-50 hover:text-indigo-600 group-hover:opacity-100 cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
