import {
  createTask,
  deleteTask,
  getGroupGeminiApiKey,
  getGroupGeminiModel,
  getWorkspaceSnapshot,
  listGroupMessages,
  setGroupGeminiModel,
  updateTask,
} from "@/lib/db";
import { parseQuickTaskInput } from "@/lib/task-parser";
import { formatShortDate, isDueToday, isOverdue } from "@/lib/utils";
import type { Group, GroupMessage, Member, MessageMeta, Task } from "@/types";

export interface AiReplyResult {
  content: string;
  meta: MessageMeta;
  createdTask?: Task;
  updatedTask?: Task;
  deletedTaskId?: string;
}

export function shouldTriggerGroupAi(
  content: string,
  forceAi?: boolean
): boolean {
  if (forceAi) return true;
  const trimmed = content.trim();
  if (!trimmed) return false;
  return /(^|\s)@ai\b|^\/ai\b|^ai:/i.test(trimmed);
}

function stripAiTrigger(content: string): string {
  return content
    .replace(/^\/ai\b\s*:?/i, "")
    .replace(/^ai:\s*/i, "")
    .replace(/(^|\s)@ai\b\s*:?/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function memberName(members: Member[], id: string | null): string {
  if (!id) return "Unassigned";
  return members.find((m) => m.id === id)?.name ?? id;
}

function urgencyScore(task: Task): number {
  if (task.status === "done") return -100;
  let score = 0;
  if (task.isMajor) score += 50;
  if (isOverdue(task.dueDate, task.status)) score += 30;
  if (task.status === "blocked") score += 20;
  if (isDueToday(task.dueDate, task.status)) score += 15;
  if (task.status === "in_progress") score += 8;
  return score;
}

function sortByUrgency(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => urgencyScore(b) - urgencyScore(a));
}

function formatTaskBullet(
  task: Task,
  members: Member[],
  groups?: Group[]
): string {
  const tags: string[] = [];
  if (task.isMajor) tags.push("P0/MAJOR");
  if (task.kind && task.kind !== "feature") {
    tags.push(task.kind.toUpperCase());
  }
  if (task.status === "blocked") tags.push("BLOCKED");
  else if (task.status === "in_progress") tags.push("In Progress");
  else if (task.status === "done") tags.push("Done");

  if (isOverdue(task.dueDate, task.status)) tags.push("OVERDUE");
  else if (isDueToday(task.dueDate, task.status)) tags.push("Due Today");
  else if (task.dueDate) tags.push(`Due ${formatShortDate(task.dueDate)}`);

  if (task.branch) tags.push(`branch:${task.branch}`);

  if (groups) {
    tags.push(`#${groups.find((g) => g.id === task.groupId)?.slug ?? task.groupId}`);
  }

  const who = memberName(members, task.assigneeId);
  const tagStr = tags.length > 0 ? `[${tags.join(" · ")}] ` : "";
  const noteStr = task.notes ? ` — ${task.notes}` : "";
  return `• ${tagStr}"${task.title}" (${who})${noteStr}`;
}

function getLastReferencedTask(
  recentMessages: GroupMessage[],
  allTasks: Task[]
): Task | undefined {
  for (let i = recentMessages.length - 1; i >= 0; i--) {
    const m = recentMessages[i];
    if (m.authorType !== "ai") continue;
    const candidateId = m.meta?.referencedTaskIds?.[0] ?? m.relatedTaskId;
    if (candidateId) {
      const found = allTasks.find((t) => t.id === candidateId);
      if (found) return found;
    }
  }
  return undefined;
}

function findBestMatchingTask(
  queryTerm: string,
  tasks: Task[],
  recentMessages: GroupMessage[]
): Task | undefined {
  const clean = queryTerm.trim().toLowerCase();
  if (!clean) return undefined;

  if (/^(it|that|this|that task|this task|the last one)$/i.test(clean)) {
    return getLastReferencedTask(recentMessages, tasks);
  }

  const exact = tasks.find((t) => t.title.toLowerCase() === clean);
  if (exact) return exact;

  const substr = tasks.find((t) => t.title.toLowerCase().includes(clean));
  if (substr) return substr;

  const words = clean
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (words.length === 0) return undefined;

  let best: { task: Task; score: number } | null = null;
  for (const t of tasks) {
    const hay = `${t.title} ${t.notes}`.toLowerCase();
    let hits = 0;
    for (const w of words) {
      if (hay.includes(w)) hits++;
    }
    if (hits > 0 && (!best || hits > best.score)) {
      best = { task: t, score: hits };
    }
  }
  return best?.task;
}

async function discoverGeminiModels(apiKey: string): Promise<string[]> {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
        apiKey
      )}`,
      { signal: AbortSignal.timeout(6000) }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      models?: Array<{
        name?: string;
        supportedGenerationMethods?: string[];
      }>;
    };
    const rawNames = (data.models ?? [])
      .filter((m) =>
        m.supportedGenerationMethods?.includes("generateContent")
      )
      .map((m) => (m.name ?? "").replace(/^models\//, ""))
      .filter(
        (name) =>
          name.startsWith("gemini") &&
          !/(embedding|imagen|veo|tts|audio|robotics|computer-use|aqa|image)/i.test(
            name
          )
      );

    // Prefer fast flash-lite / flash-latest models first for instant group chat replies
    const score = (n: string): number => {
      let s = 0;
      if (n === "gemini-flash-lite-latest") s += 150;
      else if (n.includes("flash-lite") && !n.includes("preview")) s += 130;
      else if (n === "gemini-flash-latest") s += 110;
      else if (n.includes("flash") && !n.includes("lite")) s += 80;
      else if (n.includes("pro")) s += 40;
      const ver = n.match(/gemini-(\d+(?:\.\d+)?)/);
      if (ver) s += parseFloat(ver[1]) * 5;
      if (/exp|preview/i.test(n)) s -= 15;
      return s;
    };

    return Array.from(new Set(rawNames)).sort((a, b) => score(b) - score(a));
  } catch {
    return [];
  }
}

export async function queryGemini(params: {
  apiKey: string;
  groupId: string;
  groupName: string;
  groupDescription: string;
  authorName?: string;
  authorRole?: string;
  query: string;
  groupTasks: Task[];
  members: Member[];
  recentMessages: GroupMessage[];
}): Promise<{ text: string | null; model?: string; error?: string }> {
  const formatLine = (t: Task) => {
    const owner = memberName(params.members, t.assigneeId);
    const due = t.dueDate ? formatShortDate(t.dueDate) : "No due date";
    const kindTag = (t.kind ?? "feature").toUpperCase();
    const branchTag = t.branch ? ` | Branch/PR: ${t.branch}` : "";
    return `- [${t.isMajor ? "P0/MAJOR" : "Normal"}] [${kindTag}] [${t.status}] "${t.title}" | Owner: ${owner} | Due: ${due}${branchTag}${t.notes ? ` | Notes: ${t.notes}` : ""}`;
  };

  const taskLines =
    params.groupTasks.length > 0
      ? params.groupTasks.map((t) => formatLine(t)).join("\n")
      : "(No tasks in this group yet)";

  const msgLines = params.recentMessages
    .slice(-10)
    .map((m) => `${m.authorName}: ${m.content}`)
    .join("\n");

  const systemPrompt = [
    `You are Dev AI, a sharp Staff Engineer & Release Coordinator inside the "${params.groupName}" engineering group.`,
    params.groupDescription ? `Group scope: ${params.groupDescription}` : "",
    params.authorName
      ? `Current user asking: ${params.authorName}${params.authorRole ? ` (${params.authorRole})` : ""}. When they say "I", "me", or "my", they mean ${params.authorName}.`
      : "",
    "Rules:",
    "- Keep replies crisp, technical, and easy to scan.",
    "- If the user asks for a table, matrix, or comparison, format it as a clean markdown table (`| Col | ... |`).",
    "- Otherwise use short `- ` bullets or a 2-5 line summary, using **bold** only for key task names, statuses, or release verdicts.",
    "- Never invent tasks, branches, owners, or dates not in the workspace context.",
    "- Always surface P0/MAJOR, HOTFIX, BUG, OVERDUE, and BLOCKED items first so critical ships are never missed.",
    "- If asked about release readiness or shipping, give a clear Ready/Hold verdict listing exact blockers, open P0/Major items, and pending QA tasks.",
    "- When asked about standup or workload, cover every relevant engineer/QA concisely.",
    "",
    `Engineering Tasks in ${params.groupName}:`,
    taskLines,
    "",
    `Engineering Team: ${params.members.map((m) => (m.role ? `${m.name} (${m.role})` : m.name)).join(", ")}`,
    "",
    "Recent Dev Thread:",
    msgLines || "(None)",
  ]
    .filter(Boolean)
    .join("\n");

  const runModel = async (
    model: string
  ): Promise<{ text?: string; retryable?: boolean; error?: string }> => {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(params.apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(12000),
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: `${systemPrompt}\n\n${
                      params.authorName ? `${params.authorName} asks` : "User message"
                    }: ${params.query}`,
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.25,
              maxOutputTokens: 700,
            },
          }),
        }
      );

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        const error = `HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 140)}` : ""}`;
        const retryable =
          res.status === 404 ||
          res.status === 429 ||
          res.status === 503 ||
          res.status === 500;
        return { retryable, error };
      }

      const data = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (text) return { text };
      return { retryable: true, error: "Empty response from Gemini" };
    } catch (err) {
      return {
        retryable: true,
        error: err instanceof Error ? err.message : "Network error",
      };
    }
  };

  let lastError = "";
  const cachedModel = getGroupGeminiModel(params.groupId);

  // Fast path: try the cached working model first without extra ListModels latency
  if (cachedModel) {
    const cachedAttempt = await runModel(cachedModel);
    if (cachedAttempt.text) {
      return { text: cachedAttempt.text, model: cachedModel };
    }
    lastError = cachedAttempt.error ?? "";
    if (!cachedAttempt.retryable) {
      return { text: null, error: lastError };
    }
    setGroupGeminiModel(params.groupId, "");
  }

  const discovered = await discoverGeminiModels(params.apiKey);
  const fallbackDefaults = [
    "gemini-flash-lite-latest",
    "gemini-3.1-flash-lite",
    "gemini-3.5-flash-lite",
    "gemini-flash-latest",
  ];
  const models = Array.from(
    new Set([...discovered, ...fallbackDefaults].filter((m) => m !== cachedModel))
  ).slice(0, 7);

  for (const model of models) {
    const attempt = await runModel(model);
    if (attempt.text) {
      setGroupGeminiModel(params.groupId, model);
      return { text: attempt.text, model };
    }
    lastError = attempt.error ?? lastError;
    if (!attempt.retryable) {
      return { text: null, error: lastError };
    }
  }

  return { text: null, error: lastError || "Gemini unavailable" };
}

function tryTaskMutation(params: {
  query: string;
  groupId: string;
  authorId: string;
  groupTasks: Task[];
  groups: Group[];
  members: Member[];
  recentMessages: GroupMessage[];
}): AiReplyResult | null {
  const raw = params.query.trim();

  // Questions (ending with ?) should never mutate tasks
  if (!raw || raw.endsWith("?")) return null;

  // 1. Create task naturally (guard against conversational/formatting requests)
  const addMatch = raw.match(
    /^(?:add|create|new task|track|need to|todo:|remind(?:\s+me)?(?:\s+to)?)\s+(.+)$/i
  );
  if (
    addMatch &&
    !/^(?:a\s+|an\s+|the\s+)?(?:table|chart|graph|matrix|schedule|roadmap|timeline|comparison|summary|report|recap|overview|list|breakdown|plan|status|update)\b/i.test(
      addMatch[1].trim()
    ) &&
    !/\b(?:in\s+a\s+table|as\s+a\s+table|for\s+me|of\s+our|of\s+all|of\s+the)\b/i.test(
      addMatch[1].trim()
    ) &&
    !/^(?:know|check|see|ask|understand|find|figure)\b/i.test(
      addMatch[1].trim()
    )
  ) {
    const parsed = parseQuickTaskInput(addMatch[1], params.groups, params.members);
    if (parsed.title) {
      const created = createTask({
        groupId: parsed.groupId ?? params.groupId,
        title: parsed.title,
        isMajor: parsed.isMajor,
        kind: parsed.kind,
        branch: parsed.branch,
        status: parsed.status,
        assigneeId: parsed.assigneeId ?? params.authorId,
        createdById: params.authorId,
        dueDate: parsed.dueDate,
      });
      return {
        content: `Added ${created.isMajor ? "P0/MAJOR " : ""}${
          created.kind !== "feature" ? `[${created.kind.toUpperCase()}] ` : ""
        }task: "${created.title}" (Owner: ${memberName(
          params.members,
          created.assigneeId
        )}${created.branch ? `, branch: ${created.branch}` : ""}${
          created.dueDate ? `, due ${formatShortDate(created.dueDate)}` : ""
        }).`,
        meta: {
          mode: "local",
          createdTaskId: created.id,
          referencedTaskIds: [created.id],
        },
        createdTask: created,
      };
    }
  }

  const openTasks = params.groupTasks.filter((t) => t.status !== "done");

  // 2. Mark task done
  const doneMatch = raw.match(
    /^(?:mark|complete|finish|finished|completed|close|done with)\s+(.+?)(?:\s+as\s+done|\s+done)?$/i
  );
  if (doneMatch) {
    const match = findBestMatchingTask(
      doneMatch[1],
      openTasks,
      params.recentMessages
    );
    if (match) {
      const updated = updateTask(match.id, { status: "done" });
      if (updated) {
        const remainingMajor = openTasks.filter(
          (t) => t.isMajor && t.id !== updated.id
        ).length;
        return {
          content: `Marked done: "${updated.title}". ${remainingMajor} major task${remainingMajor === 1 ? "" : "s"} remaining.`,
          meta: { mode: "local", referencedTaskIds: [updated.id] },
          updatedTask: updated,
        };
      }
    }
  }

  // 3. Start / In progress
  const startMatch = raw.match(
    /^(?:start|working on|begin|in progress)\s+(.+)$/i
  );
  if (startMatch) {
    const match = findBestMatchingTask(
      startMatch[1],
      openTasks,
      params.recentMessages
    );
    if (match) {
      const updated = updateTask(match.id, { status: "in_progress" });
      if (updated) {
        return {
          content: `Set to In Progress: "${updated.title}" (Owner: ${memberName(params.members, updated.assigneeId)}).`,
          meta: { mode: "local", referencedTaskIds: [updated.id] },
          updatedTask: updated,
        };
      }
    }
  }

  // 4. Block task (+ optional reason)
  const blockMatch =
    raw.match(/^(?:block|mark blocked)\s+(.+?)(?:\s+(?:because|by|on|waiting on|due to|-|:)\s+(.+))?$/i) ??
    raw.match(/^(.+?)\s+is\s+blocked(?:\s+(?:because|by|on|waiting on|due to)\s+(.+))?$/i);
  if (
    blockMatch &&
    !/^(what|why|how|when|where|who|is|are|any|which|show|list)/i.test(raw)
  ) {
    const match = findBestMatchingTask(
      blockMatch[1],
      openTasks,
      params.recentMessages
    );
    if (match) {
      const reason = blockMatch[2]?.trim();
      const updated = updateTask(match.id, {
        status: "blocked",
        notes: reason ? reason : match.notes,
      });
      if (updated) {
        return {
          content: `Marked BLOCKED: "${updated.title}"${updated.notes ? ` — ${updated.notes}` : ""}.`,
          meta: { mode: "local", referencedTaskIds: [updated.id] },
          updatedTask: updated,
        };
      }
    }
  }

  // 5. Make / Pin Major (or Unpin)
  const majorMatch = raw.match(
    /^(?:make|pin|mark|set)\s+(.+?)\s+(?:as\s+)?major$/i
  );
  if (majorMatch) {
    const match = findBestMatchingTask(
      majorMatch[1],
      openTasks,
      params.recentMessages
    );
    if (match) {
      const updated = updateTask(match.id, { isMajor: true });
      if (updated) {
        return {
          content: `Pinned as P0/MAJOR: "${updated.title}" — it stays pinned at the top until done.`,
          meta: { mode: "local", referencedTaskIds: [updated.id] },
          updatedTask: updated,
        };
      }
    }
  }

  // 6. Reassign owner
  const assignMatch = raw.match(
    /^(?:assign|reassign|give)\s+(.+?)\s+to\s+@?([a-z0-9-_ ]+)$/i
  );
  if (assignMatch) {
    const match = findBestMatchingTask(
      assignMatch[1],
      params.groupTasks,
      params.recentMessages
    );
    const targetName = assignMatch[2].trim().toLowerCase();
    const person = params.members.find(
      (m) =>
        m.name.toLowerCase() === targetName ||
        m.name.toLowerCase().startsWith(targetName) ||
        m.id.toLowerCase() === targetName
    );
    if (match && person) {
      const updated = updateTask(match.id, { assigneeId: person.id });
      if (updated) {
        return {
          content: `Updated owner of "${updated.title}" to ${person.name}.`,
          meta: { mode: "local", referencedTaskIds: [updated.id] },
          updatedTask: updated,
        };
      }
    }
  }

  // 7. Delete task
  const deleteMatch = raw.match(/^(?:delete|remove)\s+(?:task\s+)?(.+)$/i);
  if (deleteMatch) {
    const match = findBestMatchingTask(
      deleteMatch[1],
      params.groupTasks,
      params.recentMessages
    );
    if (match && deleteTask(match.id)) {
      return {
        content: `Deleted task: "${match.title}".`,
        meta: { mode: "local" },
        deletedTaskId: match.id,
      };
    }
  }

  return null;
}

function buildLocalReply(params: {
  groupId: string;
  groupName: string;
  query: string;
  authorId: string;
  groupTasks: Task[];
  allTasks: Task[];
  groups: Group[];
  members: Member[];
  recentMessages: GroupMessage[];
}): AiReplyResult {
  // First check natural-language task mutations (works with or without tasks existing)
  const mutated = tryTaskMutation({
    query: params.query,
    groupId: params.groupId,
    authorId: params.authorId,
    groupTasks: params.groupTasks,
    groups: params.groups,
    members: params.members,
    recentMessages: params.recentMessages,
  });
  if (mutated) return mutated;

  const q = params.query.toLowerCase();
  const openTasks = sortByUrgency(
    params.groupTasks.filter((t) => t.status !== "done")
  );
  const doneTasks = params.groupTasks.filter((t) => t.status === "done");
  const majorOpen = openTasks.filter((t) => t.isMajor);
  const blocked = openTasks.filter((t) => t.status === "blocked");
  const overdueOrToday = openTasks.filter(
    (t) => isOverdue(t.dueDate, t.status) || isDueToday(t.dueDate, t.status)
  );

  // Help / Greeting
  if (!q || /^(hi|hello|hey|help|\?)$/i.test(q)) {
    return {
      content: `${params.groupName}: ${majorOpen.length} major, ${openTasks.length} open. Try asking: "what should I do next?", "what's major?", "blockers?", "workload", or tell me "add <task> !major" / "mark <task> done".`,
      meta: { mode: "local" },
    };
  }

  // Cross-group query ("all groups", "everywhere", "across groups")
  if (/(all groups|across groups|everywhere|whole workspace|all major)/i.test(q)) {
    const allOpenMajor = sortByUrgency(
      params.allTasks.filter((t) => t.isMajor && t.status !== "done")
    );
    if (allOpenMajor.length === 0) {
      return {
        content: `All clear across all ${params.groups.length} groups — 0 open major tasks.`,
        meta: { mode: "local" },
      };
    }
    const top = allOpenMajor.slice(0, 6);
    return {
      content: `${allOpenMajor.length} open major task${allOpenMajor.length === 1 ? "" : "s"} across all groups:\n${top
        .map((t) => formatTaskBullet(t, params.members, params.groups))
        .join("\n")}`,
      meta: { mode: "local", referencedTaskIds: top.map((t) => t.id) },
    };
  }

  if (params.groupTasks.length === 0) {
    return {
      content: `${params.groupName} has 0 tasks right now. Add one above or tell me "add <task> !major" right here.`,
      meta: { mode: "local" },
    };
  }

  // Markdown Table request (when in Instant mode or fallback)
  if (/\b(table|tabular|grid|columns)\b/i.test(q)) {
    const rowsSource = openTasks.length > 0 ? openTasks : params.groupTasks;
    if (rowsSource.length === 0) {
      return {
        content: `${params.groupName} has 0 tasks to put in a table yet.`,
        meta: { mode: "local" },
      };
    }
    const header =
      "| Task | Type | Priority | Status | Owner | Branch |\n| --- | --- | --- | --- | --- | --- |";
    const rows = rowsSource.slice(0, 12).map((t) => {
      const cleanTitle = t.title.replace(/\|/g, "/");
      const kind = (t.kind ?? "feature").toUpperCase();
      const prio = t.isMajor ? "**P0 / Major**" : "Normal";
      const status =
        t.status === "in_progress"
          ? "In Progress"
          : t.status === "blocked"
            ? "Blocked"
            : t.status === "done"
              ? "Done"
              : "To Do";
      const owner = memberName(params.members, t.assigneeId);
      const branch = t.branch ? `\`${t.branch}\`` : "-";
      return `| ${cleanTitle} | ${kind} | ${prio} | ${status} | ${owner} | ${branch} |`;
    });
    return {
      content: `${header}\n${rows.join("\n")}`,
      meta: {
        mode: "local",
        referencedTaskIds: rowsSource.slice(0, 12).map((t) => t.id),
      },
    };
  }

  // Release readiness check
  if (/(release|ready|ship|deploy|go live|prod)/i.test(q)) {
    const blockers = openTasks.filter((t) => t.status === "blocked");
    const openBugs = openTasks.filter(
      (t) => t.kind === "bug" || t.kind === "hotfix"
    );
    const openQa = openTasks.filter((t) => t.kind === "qa");
    if (majorOpen.length === 0 && blockers.length === 0 && openBugs.length === 0) {
      return {
        content: `**Release Ready** for ${params.groupName}: 0 open P0/Major tasks, 0 blockers, and 0 open bugs${
          openQa.length > 0 ? ` (${openQa.length} QA check remaining)` : ""
        }.`,
        meta: { mode: "local" },
      };
    }
    const topRisks = Array.from(
      new Set([...blockers, ...majorOpen, ...openBugs])
    ).slice(0, 5);
    return {
      content: `**Hold Release** in ${params.groupName} (${majorOpen.length} P0/Major · ${blockers.length} blocked · ${openBugs.length} bug/hotfix · ${openQa.length} QA open):\n${topRisks
        .map((t) => formatTaskBullet(t, params.members))
        .join("\n")}`,
      meta: { mode: "local", referencedTaskIds: topRisks.map((t) => t.id) },
    };
  }

  // Bugs / Hotfixes / QA query
  if (/\b(bugs?|hotfix(?:es)?|qa|defects?)\b/i.test(q)) {
    const devItems = openTasks.filter(
      (t) => t.kind === "bug" || t.kind === "hotfix" || t.kind === "qa"
    );
    if (devItems.length === 0) {
      return {
        content: `0 open bugs, hotfixes, or QA tasks in ${params.groupName}.`,
        meta: { mode: "local" },
      };
    }
    return {
      content: `${devItems.length} open bug/hotfix/QA item${devItems.length === 1 ? "" : "s"} in ${params.groupName}:\n${devItems
        .slice(0, 6)
        .map((t) => formatTaskBullet(t, params.members))
        .join("\n")}`,
      meta: { mode: "local", referencedTaskIds: devItems.slice(0, 6).map((t) => t.id) },
    };
  }

  // Recommendation / Prioritization ("what next", "what should i do", "prioritize")
  if (/(what.*next|should i do|priorit|recommend|focus on|start with)/i.test(q)) {
    if (openTasks.length === 0) {
      return {
        content: `Everything in ${params.groupName} is done! Nothing pending right now.`,
        meta: { mode: "local" },
      };
    }
    const top = openTasks[0];
    const reasons: string[] = [];
    if (top.isMajor) reasons.push("marked Major");
    if (isOverdue(top.dueDate, top.status)) reasons.push("overdue");
    else if (isDueToday(top.dueDate, top.status)) reasons.push("due today");
    if (top.status === "blocked") reasons.push("currently blocked (unblock first)");
    if (top.status === "in_progress") reasons.push("already in progress");
    const reasonText =
      reasons.length > 0 ? reasons.join(", ") : "top open item";

    const runnerUp = openTasks[1];
    return {
      content: `Top priority right now (${reasonText}):\n${formatTaskBullet(top, params.members)}${
        runnerUp ? `\nNext after that: "${runnerUp.title}"` : ""
      }`,
      meta: { mode: "local", referencedTaskIds: [top.id] },
    };
  }

  // Team workload breakdown
  if (/(workload|who has|everyone|team|breakdown|overload|assigned)/i.test(q)) {
    const byOwner = new Map<string, Task[]>();
    for (const t of openTasks) {
      const key = memberName(params.members, t.assigneeId);
      const list = byOwner.get(key) ?? [];
      list.push(t);
      byOwner.set(key, list);
    }
    if (byOwner.size === 0) {
      return {
        content: `0 open tasks assigned in ${params.groupName}.`,
        meta: { mode: "local" },
      };
    }
    const lines = Array.from(byOwner.entries()).map(([owner, list]) => {
      const maj = list.filter((t) => t.isMajor).length;
      const blk = list.filter((t) => t.status === "blocked").length;
      return `• ${owner}: ${list.length} open (${maj} major${blk ? `, ${blk} blocked` : ""})`;
    });
    return {
      content: `${params.groupName} workload:\n${lines.join("\n")}`,
      meta: { mode: "local" },
    };
  }

  // Major / Priority / Focus
  if (/(major|priority|important|critical|must|miss|focus)/i.test(q)) {
    if (majorOpen.length === 0) {
      return {
        content: `All clear — 0 open major tasks in ${params.groupName} (${openTasks.length} regular open).`,
        meta: { mode: "local" },
      };
    }
    const top = majorOpen.slice(0, 5);
    return {
      content: `${majorOpen.length} open major task${majorOpen.length === 1 ? "" : "s"} in ${params.groupName}:\n${top
        .map((t) => formatTaskBullet(t, params.members))
        .join("\n")}`,
      meta: { mode: "local", referencedTaskIds: top.map((t) => t.id) },
    };
  }

  // Blockers
  if (/(block|stuck|issue|problem|waiting)/i.test(q)) {
    if (blocked.length === 0) {
      return {
        content: `No blocked tasks in ${params.groupName}. ${majorOpen.length} major task${majorOpen.length === 1 ? " is" : "s are"} moving normally.`,
        meta: { mode: "local" },
      };
    }
    return {
      content: `${blocked.length} blocked task${blocked.length === 1 ? "" : "s"} in ${params.groupName}:\n${blocked
        .slice(0, 5)
        .map((t) => formatTaskBullet(t, params.members))
        .join("\n")}`,
      meta: { mode: "local", referencedTaskIds: blocked.map((t) => t.id) },
    };
  }

  // Due today / Overdue
  if (/(today|overdue|late|deadline|due|urgent|tomorrow)/i.test(q)) {
    if (overdueOrToday.length === 0) {
      return {
        content: `Nothing overdue or due today in ${params.groupName}. (${openTasks.length} open tasks total.)`,
        meta: { mode: "local" },
      };
    }
    const top = overdueOrToday.slice(0, 5);
    return {
      content: `${overdueOrToday.length} urgent task${overdueOrToday.length === 1 ? "" : "s"}:\n${top
        .map((t) => formatTaskBullet(t, params.members))
        .join("\n")}`,
      meta: { mode: "local", referencedTaskIds: top.map((t) => t.id) },
    };
  }

  // Completed tasks
  if (/(completed|finished|done)/i.test(q)) {
    if (doneTasks.length === 0) {
      return {
        content: `No completed tasks in ${params.groupName} yet (${openTasks.length} open).`,
        meta: { mode: "local" },
      };
    }
    return {
      content: `${doneTasks.length} completed in ${params.groupName}:\n${doneTasks
        .slice(0, 4)
        .map((t) => formatTaskBullet(t, params.members))
        .join("\n")}`,
      meta: { mode: "local" },
    };
  }

  // How many / counts
  if (/(how many|count)/i.test(q)) {
    return {
      content: `${params.groupName}: ${openTasks.length} open (${majorOpen.length} major, ${blocked.length} blocked) and ${doneTasks.length} completed.`,
      meta: { mode: "local" },
    };
  }

  // All / list / pending tasks
  if (/(all tasks|list|show|pending|open|what tasks|whats left|todo)/i.test(q)) {
    if (openTasks.length === 0) {
      return {
        content: `All tasks in ${params.groupName} are done (${doneTasks.length} completed).`,
        meta: { mode: "local" },
      };
    }
    const top = openTasks.slice(0, 6);
    return {
      content: `${openTasks.length} open task${openTasks.length === 1 ? "" : "s"} in ${params.groupName}:\n${top
        .map((t) => formatTaskBullet(t, params.members))
        .join("\n")}`,
      meta: { mode: "local", referencedTaskIds: top.map((t) => t.id) },
    };
  }

  // Thread chat recap
  if (/(chat|discuss|said|conversation|thread)/i.test(q)) {
    const humanMsgs = params.recentMessages
      .filter((m) => m.authorType === "human")
      .slice(-4);
    if (humanMsgs.length === 0) {
      return {
        content: `No team messages in ${params.groupName} yet.`,
        meta: { mode: "local" },
      };
    }
    return {
      content: `Recent ${params.groupName} discussion:\n${humanMsgs
        .map((m) => `• ${m.authorName}: ${m.content}`)
        .join("\n")}`,
      meta: { mode: "local" },
    };
  }

  // Current speaker "my" / "I" / "me" lookup
  if (/\b(my|me|i have|am i)\b/i.test(q)) {
    const mine = openTasks.filter((t) => t.assigneeId === params.authorId);
    const speakerName = memberName(params.members, params.authorId);
    if (mine.length === 0) {
      return {
        content: `${speakerName} has 0 open tasks in ${params.groupName}.`,
        meta: { mode: "local" },
      };
    }
    const wantMajorOnly = /(major|important|priority)/i.test(q);
    const list = (wantMajorOnly ? mine.filter((t) => t.isMajor) : mine).slice(
      0,
      5
    );
    return {
      content: `${speakerName} has ${list.length} open${wantMajorOnly ? " major" : ""} task${list.length === 1 ? "" : "s"} in ${params.groupName}:\n${list
        .map((t) => formatTaskBullet(t, params.members))
        .join("\n")}`,
      meta: { mode: "local", referencedTaskIds: list.map((t) => t.id) },
    };
  }

  // Person lookup
  const mentionedMember = params.members.find((m) =>
    new RegExp(`\\b${m.name.toLowerCase()}\\b`, "i").test(q)
  );
  if (mentionedMember) {
    const theirTasks = openTasks.filter(
      (t) => t.assigneeId === mentionedMember.id
    );
    if (theirTasks.length === 0) {
      return {
        content: `${mentionedMember.name} has 0 open tasks in ${params.groupName}.`,
        meta: { mode: "local" },
      };
    }
    return {
      content: `${mentionedMember.name} owns ${theirTasks.length} open task${theirTasks.length === 1 ? "" : "s"} in ${params.groupName}:\n${theirTasks
        .slice(0, 5)
        .map((t) => formatTaskBullet(t, params.members))
        .join("\n")}`,
      meta: {
        mode: "local",
        referencedTaskIds: theirTasks.slice(0, 5).map((t) => t.id),
      },
    };
  }

  // Summary / Standup / Status
  if (
    /(summary|standup|status|recap|update|overview|how.*going|what.*up)/i.test(
      q
    )
  ) {
    const header = `${params.groupName} pulse: ${majorOpen.length} major open · ${blocked.length} blocked · ${openTasks.length} total open · ${doneTasks.length} done.`;
    const highlight = (majorOpen.length > 0 ? majorOpen : openTasks).slice(
      0,
      3
    );
    if (highlight.length === 0) {
      return { content: header, meta: { mode: "local" } };
    }
    return {
      content: `${header}\n${highlight
        .map((t) => formatTaskBullet(t, params.members))
        .join("\n")}`,
      meta: { mode: "local", referencedTaskIds: highlight.map((t) => t.id) },
    };
  }

  // Follow-up pronoun ("it", "that")
  if (/\b(it|that|this)\b/i.test(q)) {
    const lastTask = getLastReferencedTask(params.recentMessages, params.groupTasks);
    if (lastTask) {
      return {
        content: `${formatTaskBullet(lastTask, params.members)}\nYou can say "mark it done", "make it major", "block it waiting on X", or "assign it to <name>".`,
        meta: { mode: "local", referencedTaskIds: [lastTask.id] },
      };
    }
  }

  // Scored keyword search across tasks & recent messages
  const stopWords = new Set([
    "the",
    "is",
    "are",
    "what",
    "whats",
    "what's",
    "who",
    "when",
    "where",
    "how",
    "why",
    "did",
    "we",
    "our",
    "any",
    "in",
    "on",
    "for",
    "to",
    "of",
    "a",
    "an",
    "with",
    "about",
    "status",
    "task",
    "tasks",
    "group",
    "next",
    "action",
    "can",
    "you",
    "tell",
    "me",
  ]);
  const keywords = q
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stopWords.has(w));

  if (keywords.length > 0) {
    const scored = params.groupTasks
      .map((t) => {
        const hay = `${t.title} ${t.notes} ${memberName(params.members, t.assigneeId)}`.toLowerCase();
        const hits = keywords.reduce(
          (acc, k) => acc + (hay.includes(k) ? 1 : 0),
          0
        );
        return { task: t, hits };
      })
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits || urgencyScore(b.task) - urgencyScore(a.task));

    if (scored.length > 0) {
      const top = scored.slice(0, 3).map((x) => x.task);
      return {
        content: `Closest match${top.length === 1 ? "" : "es"} in ${params.groupName}:\n${top
          .map((t) => formatTaskBullet(t, params.members))
          .join("\n")}`,
        meta: { mode: "local", referencedTaskIds: top.map((t) => t.id) },
      };
    }

    const matchedMsgs = params.recentMessages
      .filter((m) => m.authorType === "human")
      .filter((m) => {
        const hay = m.content.toLowerCase();
        return keywords.some((k) => hay.includes(k));
      })
      .slice(-2);
    if (matchedMsgs.length > 0) {
      return {
        content: `No task matched directly, but mentioned in recent chat:\n${matchedMsgs
          .map((m) => `• ${m.authorName}: "${m.content}"`)
          .join("\n")}`,
        meta: { mode: "local" },
      };
    }
  }

  // Fallback short summary
  const focusList = (majorOpen.length > 0 ? majorOpen : openTasks).slice(0, 3);
  return {
    content:
      focusList.length > 0
        ? `${params.groupName}: ${majorOpen.length} major and ${openTasks.length} open. Top items:\n${focusList
            .map((t) => formatTaskBullet(t, params.members))
            .join("\n")}`
        : `${params.groupName} has 0 open tasks right now.`,
    meta: { mode: "local", referencedTaskIds: focusList.map((t) => t.id) },
  };
}

export async function generateGroupAiReply(params: {
  groupId: string;
  rawMessage: string;
  authorId: string;
}): Promise<AiReplyResult> {
  const snapshot = getWorkspaceSnapshot();
  const group = snapshot.groups.find((g) => g.id === params.groupId);
  const groupName = group?.name ?? "Group";
  const groupDescription = group?.description ?? "";
  const groupTasks = snapshot.tasks.filter((t) => t.groupId === params.groupId);
  const groupMemberIds = new Set(snapshot.groupMembers[params.groupId] ?? []);
  const groupMembers = snapshot.members.filter((m) =>
    groupMemberIds.has(m.id)
  );
  const recentMessages = listGroupMessages(params.groupId, 14);
  const query = stripAiTrigger(params.rawMessage);

  // Execute explicit task mutations immediately even when Gemini key is enabled
  const mutated = tryTaskMutation({
    query,
    groupId: params.groupId,
    authorId: params.authorId,
    groupTasks,
    groups: snapshot.groups,
    members: groupMembers,
    recentMessages,
  });
  if (mutated) return mutated;

  const apiKey = getGroupGeminiApiKey(params.groupId);
  const speaker = snapshot.members.find((m) => m.id === params.authorId);
  let geminiFallbackNote = "";
  if (apiKey && query) {
    const geminiResult = await queryGemini({
      apiKey,
      groupId: params.groupId,
      groupName,
      groupDescription,
      authorName: speaker?.name,
      authorRole: speaker?.role,
      query,
      groupTasks,
      members: groupMembers,
      recentMessages,
    });
    if (geminiResult.text) {
      return {
        content: geminiResult.text,
        meta: { mode: "gemini" },
      };
    }
    if (geminiResult.error && /HTTP (400|401|403)/.test(geminiResult.error)) {
      geminiFallbackNote =
        "\n(Gemini key was rejected — check AI Mode settings; answered with Instant AI.)";
    }
  }

  const localReply = buildLocalReply({
    groupId: params.groupId,
    groupName,
    query,
    authorId: params.authorId,
    groupTasks,
    allTasks: snapshot.tasks,
    groups: snapshot.groups,
    members: groupMembers,
    recentMessages,
  });

  if (geminiFallbackNote) {
    return {
      ...localReply,
      content: `${localReply.content}${geminiFallbackNote}`,
    };
  }
  return localReply;
}
