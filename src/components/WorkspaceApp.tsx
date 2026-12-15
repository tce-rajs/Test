"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Anchor,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Hash,
  KeyRound,
  Link2,
  LogOut,
  Maximize2,
  MessageSquare,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { GroupThread } from "@/components/GroupThread";
import { MajorAnchorStrip } from "@/components/MajorAnchorStrip";
import { QuickLoginGate } from "@/components/QuickLoginGate";
import { TaskRow } from "@/components/TaskRow";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { parseQuickTaskInput } from "@/lib/task-parser";
import { cn, formatShortDate, getMemberColorClasses } from "@/lib/utils";
import type {
  Group,
  GroupInvite,
  GroupMessage,
  Member,
  Task,
  TaskKind,
  TaskStatus,
  WorkspaceSnapshot,
} from "@/types";

interface WorkspaceAppProps {
  initialData: WorkspaceSnapshot;
  initialInviteCode?: string | null;
  initialInviteIdentifier?: string | null;
}

type FilterMode = "all" | "major" | "bugs" | "blocked" | "mine";

const MEMBER_STORAGE_KEY = "anchor_active_member";

function subscribeMemberStorage(callback: () => void) {
  const onCustom = () => callback();
  window.addEventListener("storage", callback);
  window.addEventListener("anchor-member-change", onCustom);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener("anchor-member-change", onCustom);
  };
}

function getStoredMemberSnapshot(): string {
  try {
    return window.localStorage.getItem(MEMBER_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function getStoredMemberServerSnapshot(): string {
  return "__ssr__";
}

function touchMutationRef(ref: { current: number }) {
  ref.current = Date.now();
}

export function WorkspaceApp({
  initialData,
  initialInviteCode = null,
  initialInviteIdentifier = null,
}: WorkspaceAppProps) {
  const [groups, setGroups] = useState<Group[]>(initialData.groups);
  const [members, setMembers] = useState<Member[]>(initialData.members);
  const [groupMembers, setGroupMembers] = useState<Record<string, string[]>>(
    initialData.groupMembers
  );
  const [tasks, setTasks] = useState<Task[]>(initialData.tasks);
  const [messages, setMessages] = useState<GroupMessage[]>(
    initialData.messages
  );
  const [invites, setInvites] = useState<GroupInvite[]>(initialData.invites);
  const [aiConfiguredGroups, setAiConfiguredGroups] = useState<
    Record<string, boolean>
  >(initialData.aiConfiguredGroups);
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(
    initialInviteCode
  );
  const [joiningInvite, setJoiningInvite] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const [selectedView, setSelectedView] = useState<string>(
    initialData.groups[0]?.id ?? "all-major"
  );
  const storedMemberId = useSyncExternalStore(
    subscribeMemberStorage,
    getStoredMemberSnapshot,
    getStoredMemberServerSnapshot
  );
  const activeMemberId =
    storedMemberId && storedMemberId !== "__ssr__"
      ? storedMemberId
      : initialData.members[0]?.id ?? "you";
  const needsLogin =
    storedMemberId !== "__ssr__" &&
    (!storedMemberId || !members.some((m) => m.id === storedMemberId));
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [showDone, setShowDone] = useState(false);
  const [mobileThreadOpen, setMobileThreadOpen] = useState(false);
  const [chatMinimized, setChatMinimized] = useState(false);
  const [chatFloating, setChatFloating] = useState(false);
  const [chatPos, setChatPos] = useState<{ x: number; y: number }>({
    x: 24,
    y: 24,
  });
  const chatBoxRef = useRef<HTMLDivElement>(null);

  // Quick-capture state
  const [quickInput, setQuickInput] = useState("");
  const [forceMajor, setForceMajor] = useState(false);
  const [quickKind, setQuickKind] = useState<TaskKind | "">("");
  const [quickBranch, setQuickBranch] = useState("");
  const [quickDue, setQuickDue] = useState<string | null>(null);
  const [quickAssignee, setQuickAssignee] = useState<string>("");
  const [creatingTask, setCreatingTask] = useState(false);
  const [taskError, setTaskError] = useState<string | null>(null);
  const quickInputRef = useRef<HTMLInputElement>(null);

  // Thread sending state
  const [sendingMsg, setSendingMsg] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const lastMutationAtRef = useRef<number>(0);

  // Modals / Inline Forms
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupDesc, setNewGroupDesc] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);

  const [showNewMember, setShowNewMember] = useState(false);
  const [newMemberName, setNewMemberName] = useState("");
  const [newMemberRole, setNewMemberRole] = useState("");

  const [showSettings, setShowSettings] = useState(false);
  const [geminiKeyDraft, setGeminiKeyDraft] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsFeedback, setSettingsFeedback] = useState<{
    ok: boolean;
    detail: string;
  } | null>(null);

  // Global "/" shortcut to focus quick task capture
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA" &&
        document.activeElement?.tagName !== "SELECT"
      ) {
        e.preventDefault();
        quickInputRef.current?.focus();
      } else if (e.key === "Escape") {
        setShowSettings(false);
        setShowNewGroup(false);
        setShowNewMember(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const selectActiveMember = (memberId: string) => {
    try {
      window.localStorage.setItem(MEMBER_STORAGE_KEY, memberId);
      window.dispatchEvent(new Event("anchor-member-change"));
    } catch {
      // ignore
    }
  };

  const handleSwitchUser = () => {
    try {
      window.localStorage.removeItem(MEMBER_STORAGE_KEY);
      window.dispatchEvent(new Event("anchor-member-change"));
    } catch {
      // ignore
    }
  };

  // Lightweight live sync so teammates see new messages & tasks automatically
  useEffect(() => {
    const syncWorkspace = async () => {
      if (
        document.hidden ||
        sendingMsg ||
        creatingTask ||
        Date.now() - lastMutationAtRef.current < 1500
      ) {
        return;
      }
      try {
        const res = await fetch("/api/workspace", { cache: "no-store" });
        if (!res.ok) return;
        if (Date.now() - lastMutationAtRef.current < 1500) return;
        const snap = (await res.json()) as WorkspaceSnapshot;
        setGroups(snap.groups);
        setMembers(snap.members);
        setGroupMembers(snap.groupMembers);
        setTasks(snap.tasks);
        setMessages((prev) => {
          const pendingOptimistic = prev.filter((m) => m.id.startsWith("opt-"));
          return pendingOptimistic.length > 0
            ? [...snap.messages, ...pendingOptimistic]
            : snap.messages;
        });
        setInvites(snap.invites);
        setAiConfiguredGroups(snap.aiConfiguredGroups);
        setSelectedView((prev) => {
          if (prev === "all-major") return prev;
          return snap.groups.some((g) => g.id === prev)
            ? prev
            : snap.groups[0]?.id ?? "all-major";
        });
      } catch {
        // ignore transient polling failures
      }
    };

    const interval = setInterval(() => {
      void syncWorkspace();
    }, 4000);
    return () => clearInterval(interval);
  }, [sendingMsg, creatingTask]);

  const isGlobalMajorView = selectedView === "all-major";
  const currentGroup = useMemo(
    () => groups.find((g) => g.id === selectedView) ?? groups[0],
    [groups, selectedView]
  );
  const activeMember = useMemo(
    () =>
      members.find((m) => m.id === activeMemberId) ??
      members[0] ?? {
        id: "you",
        name: "You",
        role: "Owner",
        initials: "YO",
        color: "indigo",
      },
    [members, activeMemberId]
  );

  const currentGroupMembers = useMemo(() => {
    if (isGlobalMajorView || !currentGroup) return members;
    const ids = new Set(groupMembers[currentGroup.id] ?? []);
    return members.filter((m) => ids.has(m.id));
  }, [isGlobalMajorView, currentGroup, groupMembers, members]);

  // Live parser preview for Quick Capture
  const parsedPreview = useMemo(
    () => parseQuickTaskInput(quickInput, groups, currentGroupMembers),
    [quickInput, groups, currentGroupMembers]
  );

  const visibleTasks = useMemo(() => {
    const base = isGlobalMajorView
      ? tasks.filter((t) => t.isMajor || t.status === "blocked")
      : tasks.filter((t) => t.groupId === currentGroup?.id);

    const byFilter = base.filter((t) => {
      if (filterMode === "major") return t.isMajor;
      if (filterMode === "bugs")
        return t.kind === "bug" || t.kind === "hotfix";
      if (filterMode === "blocked") return t.status === "blocked";
      if (filterMode === "mine") return t.assigneeId === activeMember.id;
      return true;
    });

    const q = searchQuery.trim().toLowerCase();
    const bySearch = q
      ? byFilter.filter(
          (t) =>
            t.title.toLowerCase().includes(q) ||
            t.notes.toLowerCase().includes(q) ||
            t.branch.toLowerCase().includes(q) ||
            t.kind.toLowerCase().includes(q)
        )
      : byFilter;

    return [...bySearch].sort((a, b) => {
      if (a.status === "done" && b.status !== "done") return 1;
      if (a.status !== "done" && b.status === "done") return -1;
      if (a.isMajor !== b.isMajor) return a.isMajor ? -1 : 1;
      return (a.dueDate ?? "9999-12-31").localeCompare(
        b.dueDate ?? "9999-12-31"
      );
    });
  }, [
    tasks,
    isGlobalMajorView,
    currentGroup?.id,
    filterMode,
    activeMember.id,
    searchQuery,
  ]);

  const openMajorTasks = useMemo(
    () => visibleTasks.filter((t) => t.isMajor && t.status !== "done"),
    [visibleTasks]
  );
  const openTasks = useMemo(
    () => visibleTasks.filter((t) => t.status !== "done"),
    [visibleTasks]
  );
  const doneTasks = useMemo(
    () => visibleTasks.filter((t) => t.status === "done"),
    [visibleTasks]
  );

  const totalOpenMajorCount = useMemo(
    () => tasks.filter((t) => t.isMajor && t.status !== "done").length,
    [tasks]
  );

  const currentGroupMessages = useMemo(
    () => messages.filter((m) => m.groupId === currentGroup?.id),
    [messages, currentGroup?.id]
  );

  const currentGroupInvites = useMemo(
    () => invites.filter((inv) => inv.groupId === currentGroup?.id),
    [invites, currentGroup?.id]
  );

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickInput.trim() || creatingTask || !currentGroup) return;
    setCreatingTask(true);
    setTaskError(null);
    try {
      const targetGroupId =
        parsedPreview.groupId ?? currentGroup?.id ?? groups[0]?.id;
      const shouldMarkMajor =
        isGlobalMajorView || forceMajor || parsedPreview.isMajor;
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quickInput,
          groupId: targetGroupId,
          isMajor: shouldMarkMajor,
          kind: quickKind || parsedPreview.kind,
          branch: quickBranch.trim() || parsedPreview.branch,
          dueDate: quickDue ?? parsedPreview.dueDate,
          assigneeId:
            quickAssignee ||
            parsedPreview.assigneeId ||
            activeMember?.id ||
            null,
          createdById: activeMember?.id ?? null,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setTaskError(err.error || "Could not create task.");
        return;
      }
      const data = (await res.json()) as { task: Task };
      lastMutationAtRef.current = Date.now();
      setTasks((prev) => [data.task, ...prev]);
      if (parsedPreview.groupId && !isGlobalMajorView) {
        setSelectedView(parsedPreview.groupId);
      }
      setQuickInput("");
      setForceMajor(false);
      setQuickKind("");
      setQuickBranch("");
      setQuickDue(null);
      setQuickAssignee("");
    } catch {
      setTaskError("Network error while adding task.");
    } finally {
      setCreatingTask(false);
    }
  };

  const handleUpdateTask = async (
    taskId: string,
    patch: Partial<{
      isMajor: boolean;
      kind: TaskKind;
      branch: string;
      status: TaskStatus;
      assigneeId: string | null;
      notes: string;
    }>
  ) => {
    lastMutationAtRef.current = Date.now();
    setTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, ...patch } : t))
    );
    const res = await fetch(`/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      lastMutationAtRef.current = Date.now();
      const data = (await res.json()) as { task: Task };
      setTasks((prev) => prev.map((t) => (t.id === taskId ? data.task : t)));
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    lastMutationAtRef.current = Date.now();
    setTasks((prev) => prev.filter((t) => t.id !== taskId));
    await fetch(`/api/tasks/${taskId}`, { method: "DELETE" });
  };

  const handleSendMessage = async (content: string, askAi: boolean) => {
    if (!currentGroup || sendingMsg) return;
    setSendingMsg(true);
    setThreadError(null);

    const optId = `opt-${Date.now()}`;
    const optimisticMsg: GroupMessage = {
      id: optId,
      groupId: currentGroup.id,
      authorId: activeMember.id,
      authorName: activeMember.name,
      authorType: "human",
      content: content.trim(),
      relatedTaskId: null,
      meta: null,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticMsg]);

    try {
      const res = await fetch("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          groupId: currentGroup.id,
          authorId: activeMember.id,
          content,
          askAi,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setMessages((prev) => prev.filter((m) => m.id !== optId));
        setThreadError(err.error || "Failed to send message.");
        return;
      }
      const data = (await res.json()) as {
        message: GroupMessage;
        aiMessage: GroupMessage | null;
        createdTask: Task | null;
        updatedTask: Task | null;
        deletedTaskId: string | null;
      };
      lastMutationAtRef.current = Date.now();
      setMessages((prev) => {
        const withoutOpt = prev.filter((m) => m.id !== optId);
        const next = [...withoutOpt, data.message];
        if (data.aiMessage) next.push(data.aiMessage);
        return next;
      });
      if (data.createdTask) {
        setTasks((prev) => [data.createdTask!, ...prev]);
      }
      if (data.updatedTask) {
        setTasks((prev) =>
          prev.map((t) =>
            t.id === data.updatedTask!.id ? data.updatedTask! : t
          )
        );
      }
      if (data.deletedTaskId) {
        setTasks((prev) => prev.filter((t) => t.id !== data.deletedTaskId));
      }
    } catch {
      setMessages((prev) => prev.filter((m) => m.id !== optId));
      setThreadError("Could not reach the server. Please try again.");
    } finally {
      setSendingMsg(false);
    }
  };

  const handleDeleteMessage = async (messageId: string) => {
    lastMutationAtRef.current = Date.now();
    setMessages((prev) => prev.filter((m) => m.id !== messageId));
    await fetch(`/api/messages/${messageId}`, { method: "DELETE" });
  };

  const handleClearThread = async () => {
    if (!currentGroup) return;
    lastMutationAtRef.current = Date.now();
    setMessages((prev) => prev.filter((m) => m.groupId !== currentGroup.id));
    await fetch(`/api/messages/clear?groupId=${encodeURIComponent(currentGroup.id)}`, {
      method: "DELETE",
    });
  };

  const handleAskAiAboutTask = async (task: Task) => {
    if (isGlobalMajorView && task.groupId) {
      setSelectedView(task.groupId);
    }
    setChatMinimized(false);
    setMobileThreadOpen(true);
    await handleSendMessage(
      `@ai status and next action on "${task.title}"?`,
      true
    );
  };

  const handleChatHeaderPointerDown = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (e.button !== 0) return;
    const boxEl = chatBoxRef.current;
    const rect = boxEl?.getBoundingClientRect();
    const width = 380;
    const height = 540;
    const startLeft =
      chatFloating && rect
        ? rect.left
        : Math.max(
            12,
            Math.min(
              rect ? rect.left : window.innerWidth - width - 20,
              window.innerWidth - width - 12
            )
          );
    const startTop =
      chatFloating && rect
        ? rect.top
        : Math.max(
            12,
            Math.min(rect ? rect.top : 72, window.innerHeight - height - 12)
          );

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    let moved = chatFloating;

    const onMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startClientX;
      const dy = moveEvent.clientY - startClientY;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      if (!moved) {
        moved = true;
        setChatFloating(true);
      }
      const nextX = Math.max(
        12,
        Math.min(startLeft + dx, window.innerWidth - width - 12)
      );
      const nextY = Math.max(
        12,
        Math.min(startTop + dy, window.innerHeight - 120)
      );
      setChatPos({ x: nextX, y: nextY });
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handlePromoteMessageToMajor = async (msg: GroupMessage) => {
    const res = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        groupId: msg.groupId,
        title: msg.content.slice(0, 120),
        notes: `Captured from ${msg.authorName} in group thread`,
        isMajor: true,
        kind: /\b(bug|hotfix|crash|error|broken|regression)\b/i.test(
          msg.content
        )
          ? "bug"
          : "feature",
        dueDate: null,
        assigneeId: activeMember?.id ?? null,
        createdById: activeMember?.id ?? null,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { task: Task };
      setTasks((prev) => [data.task, ...prev]);
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim() || creatingGroup) return;
    setCreatingGroup(true);
    setGroupError(null);
    try {
      const res = await fetch("/api/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newGroupName,
          description: newGroupDesc,
          createdById: activeMember.id,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setGroupError(err.error || "Could not create group.");
        return;
      }
      const data = (await res.json()) as { group: Group; memberIds: string[] };
      lastMutationAtRef.current = Date.now();
      setGroups((prev) => [...prev, data.group]);
      setGroupMembers((prev) => ({
        ...prev,
        [data.group.id]: data.memberIds,
      }));
      setSelectedView(data.group.id);
      setNewGroupName("");
      setNewGroupDesc("");
      setShowNewGroup(false);
    } catch {
      setGroupError("Network error while creating group.");
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleDeleteGroup = async (groupId: string) => {
    touchMutationRef(lastMutationAtRef);
    const res = await fetch(`/api/groups/${groupId}`, { method: "DELETE" });
    if (res.ok) {
      touchMutationRef(lastMutationAtRef);
      const remaining = groups.filter((g) => g.id !== groupId);
      setGroups(remaining);
      setTasks((prev) => prev.filter((t) => t.groupId !== groupId));
      setMessages((prev) => prev.filter((m) => m.groupId !== groupId));
      if (selectedView === groupId) {
        setSelectedView(remaining[0]?.id ?? "all-major");
      }
    }
  };

  const handleCreateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemberName.trim()) return;
    const res = await fetch("/api/members", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: newMemberName,
        role: newMemberRole || "Member",
        groupId: currentGroup?.id,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { member: Member };
      touchMutationRef(lastMutationAtRef);
      setMembers((prev) =>
        prev.some((m) => m.id === data.member.id)
          ? prev
          : [...prev, data.member]
      );
      if (currentGroup) {
        setGroupMembers((prev) => {
          const existing = prev[currentGroup.id] ?? [];
          if (existing.includes(data.member.id)) return prev;
          return {
            ...prev,
            [currentGroup.id]: [...existing, data.member.id],
          };
        });
      }
      selectActiveMember(data.member.id);
      setNewMemberName("");
      setNewMemberRole("");
      setShowNewMember(false);
    }
  };

  const invitedGroup = useMemo(() => {
    if (!pendingInviteCode) return null;
    return (
      groups.find((g) => g.inviteCode === pendingInviteCode) ?? null
    );
  }, [groups, pendingInviteCode]);

  const clearInviteUrl = () => {
    setPendingInviteCode(null);
    setInviteError(null);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("invite") || url.searchParams.has("id")) {
        url.searchParams.delete("invite");
        url.searchParams.delete("id");
        window.history.replaceState(null, "", url.pathname + url.search);
      }
    } catch {
      // ignore
    }
  };

  const handleJoinByName = async (
    name: string,
    role: string,
    email?: string
  ) => {
    if (invitedGroup && pendingInviteCode) {
      const res = await fetch("/api/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "accept",
          inviteCode: pendingInviteCode,
          name,
          email,
          role,
        }),
      });
      if (!res.ok) throw new Error("Failed to join group");
      const data = (await res.json()) as {
        group: Group;
        member: Member;
        memberIds: string[];
      };
      touchMutationRef(lastMutationAtRef);
      setMembers((prev) =>
        prev.some((m) => m.id === data.member.id)
          ? prev
          : [...prev, data.member]
      );
      setGroupMembers((prev) => ({
        ...prev,
        [data.group.id]: data.memberIds,
      }));
      setInvites((prev) =>
        prev.filter(
          (i) =>
            !(
              i.groupId === data.group.id &&
              (i.identifier === email?.toLowerCase() ||
                i.identifier === name.toLowerCase())
            )
        )
      );
      selectActiveMember(data.member.id);
      setSelectedView(data.group.id);
      clearInviteUrl();
      return;
    }

    const res = await fetch("/api/members", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        role,
        email,
        groupId: currentGroup?.id,
      }),
    });
    if (!res.ok) {
      throw new Error("Failed to join");
    }
    const data = (await res.json()) as {
      member: Member;
      joinedGroupIds?: string[];
    };
    touchMutationRef(lastMutationAtRef);
    setMembers((prev) =>
      prev.some((m) => m.id === data.member.id)
        ? prev
        : [...prev, data.member]
    );
    const joinedIds = data.joinedGroupIds ?? (currentGroup ? [currentGroup.id] : []);
    if (joinedIds.length > 0) {
      setGroupMembers((prev) => {
        const next = { ...prev };
        for (const gid of joinedIds) {
          const existing = next[gid] ?? [];
          if (!existing.includes(data.member.id)) {
            next[gid] = [...existing, data.member.id];
          }
        }
        return next;
      });
      setInvites((prev) =>
        prev.filter(
          (i) =>
            !(
              joinedIds.includes(i.groupId) &&
              (i.identifier === email?.toLowerCase() ||
                i.identifier === name.toLowerCase())
            )
        )
      );
      setSelectedView(joinedIds[0]);
    }
    selectActiveMember(data.member.id);
    clearInviteUrl();
  };

  const handlePickExistingOnLogin = async (memberId: string) => {
    if (invitedGroup && pendingInviteCode) {
      const res = await fetch("/api/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "accept",
          inviteCode: pendingInviteCode,
          memberId,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          group: Group;
          memberIds: string[];
        };
        touchMutationRef(lastMutationAtRef);
        setGroupMembers((prev) => ({
          ...prev,
          [data.group.id]: data.memberIds,
        }));
        setSelectedView(data.group.id);
      }
    }
    selectActiveMember(memberId);
    clearInviteUrl();
  };

  const handleAcceptInviteAsCurrentUser = async () => {
    if (!pendingInviteCode || !invitedGroup || joiningInvite) return;
    setJoiningInvite(true);
    setInviteError(null);
    try {
      const res = await fetch("/api/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "accept",
          inviteCode: pendingInviteCode,
          memberId: activeMember.id,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setInviteError(err.error || "Could not join group.");
        return;
      }
      const data = (await res.json()) as {
        group: Group;
        memberIds: string[];
      };
      touchMutationRef(lastMutationAtRef);
      setGroupMembers((prev) => ({
        ...prev,
        [data.group.id]: data.memberIds,
      }));
      setSelectedView(data.group.id);
      clearInviteUrl();
    } catch {
      setInviteError("Network error while joining group.");
    } finally {
      setJoiningInvite(false);
    }
  };

  const handleRegenerateInvite = async (groupId: string) => {
    touchMutationRef(lastMutationAtRef);
    const res = await fetch("/api/invites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "regenerate", groupId }),
    });
    if (res.ok) {
      touchMutationRef(lastMutationAtRef);
      const data = (await res.json()) as {
        groupId: string;
        inviteCode: string;
      };
      setGroups((prev) =>
        prev.map((g) =>
          g.id === data.groupId ? { ...g, inviteCode: data.inviteCode } : g
        )
      );
    }
  };

  const handleInviteIdentifier = async (identifier: string, role: string) => {
    if (!currentGroup) return;
    touchMutationRef(lastMutationAtRef);
    const res = await fetch("/api/invites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "invite_identifier",
        groupId: currentGroup.id,
        identifier,
        role,
        invitedById: activeMember.id,
      }),
    });
    if (res.ok) {
      touchMutationRef(lastMutationAtRef);
      const data = (await res.json()) as {
        status: "added_existing" | "pending";
        invite?: GroupInvite;
        member?: Member;
        memberIds: string[];
      };
      setGroupMembers((prev) => ({
        ...prev,
        [currentGroup.id]: data.memberIds,
      }));
      if (data.status === "pending" && data.invite) {
        setInvites((prev) => [
          data.invite!,
          ...prev.filter((i) => i.id !== data.invite!.id),
        ]);
      }
    }
  };

  const handleCancelInvite = async (inviteId: string) => {
    touchMutationRef(lastMutationAtRef);
    setInvites((prev) => prev.filter((i) => i.id !== inviteId));
    await fetch("/api/invites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "cancel", inviteId }),
    });
  };

  const handleToggleGroupMember = async (
    memberId: string,
    inGroup: boolean
  ) => {
    if (!currentGroup) return;
    touchMutationRef(lastMutationAtRef);
    const res = await fetch(`/api/groups/${currentGroup.id}/members`, {
      method: inGroup ? "POST" : "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberId }),
    });
    if (res.ok) {
      touchMutationRef(lastMutationAtRef);
      const data = (await res.json()) as { memberIds: string[] };
      setGroupMembers((prev) => ({
        ...prev,
        [currentGroup.id]: data.memberIds,
      }));
    }
  };

  const handleAddNewMemberToGroup = async (name: string, role: string) => {
    if (!currentGroup) return;
    touchMutationRef(lastMutationAtRef);
    const res = await fetch(`/api/groups/${currentGroup.id}/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, role }),
    });
    if (res.ok) {
      touchMutationRef(lastMutationAtRef);
      const data = (await res.json()) as {
        member?: Member;
        memberIds: string[];
      };
      if (data.member) {
        setMembers((prev) =>
          prev.some((m) => m.id === data.member!.id)
            ? prev
            : [...prev, data.member!]
        );
      }
      setGroupMembers((prev) => ({
        ...prev,
        [currentGroup.id]: data.memberIds,
      }));
    }
  };

  const handleDeleteMember = async (memberId: string) => {
    touchMutationRef(lastMutationAtRef);
    const res = await fetch(`/api/members/${memberId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      touchMutationRef(lastMutationAtRef);
      const remainingMembers = members.filter((m) => m.id !== memberId);
      setMembers(remainingMembers);
      setGroupMembers((prev) => {
        const next: Record<string, string[]> = {};
        for (const [gid, ids] of Object.entries(prev)) {
          next[gid] = ids.filter((id) => id !== memberId);
        }
        return next;
      });
      setTasks((prev) =>
        prev.map((t) =>
          t.assigneeId === memberId ? { ...t, assigneeId: null } : t
        )
      );
      if (activeMember.id === memberId) {
        if (remainingMembers.length > 0) {
          selectActiveMember(remainingMembers[0].id);
        } else {
          handleSwitchUser();
        }
      }
    }
  };

  const isCurrentGroupAiConfigured = Boolean(
    currentGroup && aiConfiguredGroups[currentGroup.id]
  );

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentGroup) return;
    setSavingSettings(true);
    setSettingsFeedback(null);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          groupId: currentGroup.id,
          geminiApiKey: geminiKeyDraft,
          testConnection: Boolean(
            geminiKeyDraft.trim() || isCurrentGroupAiConfigured
          ),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          groupId: string;
          aiConfigured: boolean;
          testStatus?: { ok: boolean; detail: string };
        };
        setAiConfiguredGroups((prev) => ({
          ...prev,
          [data.groupId]: data.aiConfigured,
        }));
        setGeminiKeyDraft("");
        if (data.testStatus) {
          setSettingsFeedback(data.testStatus);
        } else {
          setSettingsFeedback({
            ok: true,
            detail: data.aiConfigured
              ? `Gemini key saved for ${currentGroup.name}.`
              : `${currentGroup.name} uses Instant AI.`,
          });
        }
      }
    } finally {
      setSavingSettings(false);
    }
  };

  const handleClearGeminiKey = async () => {
    if (!currentGroup) return;
    setSavingSettings(true);
    setSettingsFeedback(null);
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupId: currentGroup.id, clearKey: true }),
      });
      if (res.ok) {
        setAiConfiguredGroups((prev) => ({
          ...prev,
          [currentGroup.id]: false,
        }));
        setGeminiKeyDraft("");
        setSettingsFeedback({
          ok: true,
          detail: `Cleared Gemini key for ${currentGroup.name} — using Instant AI.`,
        });
      }
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div className="flex h-screen w-full overflow-hidden bg-zinc-50 text-zinc-900">
      {/* Left Minimal Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col justify-between border-r border-zinc-200/80 bg-white p-3.5 md:flex">
        <div className="space-y-5">
          {/* Brand */}
          <div className="flex items-center justify-between px-1.5">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-white">
                <Anchor className="h-4 w-4" />
              </div>
              <div>
                <h1 className="text-sm font-semibold tracking-tight text-zinc-900">
                  Anchor Dev
                </h1>
                <p className="text-[10px] text-zinc-400">
                  Engineering tasks &amp; @ai standup
                </p>
              </div>
            </div>
          </div>

          {/* Radar */}
          <div className="space-y-1">
            <p className="px-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Release Radar
            </p>
            <button
              type="button"
              onClick={() => setSelectedView("all-major")}
              className={cn(
                "flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer",
                isGlobalMajorView
                  ? "bg-amber-50 text-amber-900"
                  : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
              )}
            >
              <span className="flex items-center gap-2">
                <Anchor
                  className={cn(
                    "h-3.5 w-3.5",
                    isGlobalMajorView ? "text-amber-600" : "text-zinc-400"
                  )}
                />
                All P0 &amp; Blocked
              </span>
              {totalOpenMajorCount > 0 && (
                <span className="rounded-full bg-amber-200/70 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                  {totalOpenMajorCount}
                </span>
              )}
            </button>
          </div>

          {/* Groups */}
          <div className="space-y-1">
            <div className="flex items-center justify-between px-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Groups
              </p>
              <button
                type="button"
                onClick={() => setShowNewGroup((v) => !v)}
                title="Create new group"
                className="rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {showNewGroup && (
              <form
                onSubmit={handleCreateGroup}
                className="mb-2 space-y-1.5 rounded-lg border border-zinc-200 bg-zinc-50 p-2"
              >
                <input
                  type="text"
                  autoFocus
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="Squad name (e.g. Backend, QA)"
                  className="w-full rounded border border-zinc-200 bg-white px-2 py-1 text-xs focus:border-zinc-400 focus:outline-none"
                />
                <input
                  type="text"
                  value={newGroupDesc}
                  onChange={(e) => setNewGroupDesc(e.target.value)}
                  placeholder="Short description..."
                  className="w-full rounded border border-zinc-200 bg-white px-2 py-1 text-xs focus:border-zinc-400 focus:outline-none"
                />
                {groupError && (
                  <p className="text-[11px] text-rose-600">{groupError}</p>
                )}
                <div className="flex justify-end gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setShowNewGroup(false);
                      setGroupError(null);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="xs"
                    disabled={!newGroupName.trim() || creatingGroup}
                  >
                    {creatingGroup ? "Creating..." : "Create"}
                  </Button>
                </div>
              </form>
            )}

            <div className="space-y-0.5">
              {groups.map((group) => {
                const active = !isGlobalMajorView && selectedView === group.id;
                const openMajor = tasks.filter(
                  (t) =>
                    t.groupId === group.id && t.isMajor && t.status !== "done"
                ).length;

                return (
                  <div
                    key={group.id}
                    className={cn(
                      "group flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors",
                      active
                        ? "bg-zinc-900 text-white"
                        : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedView(group.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                    >
                      <Hash
                        className={cn(
                          "h-3.5 w-3.5 shrink-0",
                          active ? "text-zinc-300" : "text-zinc-400"
                        )}
                      />
                      <span className="truncate">{group.name}</span>
                    </button>

                    <div className="flex items-center gap-1">
                      {openMajor > 0 && (
                        <span
                          className={cn(
                            "rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                            active
                              ? "bg-amber-400/20 text-amber-300"
                              : "bg-amber-100 text-amber-800"
                          )}
                        >
                          {openMajor}
                        </span>
                      )}
                      {groups.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleDeleteGroup(group.id)}
                          title={`Delete ${group.name}`}
                          className={cn(
                            "hidden rounded p-0.5 group-hover:inline-flex cursor-pointer",
                            active
                              ? "text-zinc-400 hover:text-rose-300"
                              : "text-zinc-400 hover:text-rose-600"
                          )}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom: Active Person & AI Mode */}
        <div className="space-y-2 border-t border-zinc-200/80 pt-3">
          <div className="flex items-center justify-between px-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Signed in as
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowNewMember((v) => !v)}
                title="Add team person"
                className="rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleSwitchUser}
                title="Switch user / Quick Sign In"
                className="rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {showNewMember && (
            <form
              onSubmit={handleCreateMember}
              className="space-y-1.5 rounded-lg border border-zinc-200 bg-zinc-50 p-2"
            >
              <input
                type="text"
                autoFocus
                value={newMemberName}
                onChange={(e) => setNewMemberName(e.target.value)}
                placeholder="Person name..."
                className="w-full rounded border border-zinc-200 bg-white px-2 py-1 text-xs focus:border-zinc-400 focus:outline-none"
              />
              <input
                type="text"
                value={newMemberRole}
                onChange={(e) => setNewMemberRole(e.target.value)}
                placeholder="Role (e.g. Backend)"
                className="w-full rounded border border-zinc-200 bg-white px-2 py-1 text-xs focus:border-zinc-400 focus:outline-none"
              />
              <div className="flex justify-end gap-1">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setShowNewMember(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" size="xs">
                  Add
                </Button>
              </div>
            </form>
          )}

          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold",
                getMemberColorClasses(activeMember.color).avatar
              )}
            >
              {activeMember.initials}
            </span>
            <select
              aria-label="Acting as member"
              value={activeMember?.id ?? ""}
              onChange={(e) => selectActiveMember(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1.5 text-xs font-medium text-zinc-800 focus:border-zinc-400 focus:outline-none cursor-pointer"
            >
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.role})
                </option>
              ))}
            </select>
            {members.length > 1 && (
              <button
                type="button"
                onClick={() => void handleDeleteMember(activeMember.id)}
                title={`Remove ${activeMember.name} from workspace`}
                aria-label={`Remove ${activeMember.name}`}
                className="shrink-0 rounded-lg p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {currentGroup && (
            <button
              type="button"
              onClick={() => {
                setSettingsFeedback(null);
                setShowSettings(true);
              }}
              className="flex w-full items-center justify-between rounded-lg border border-zinc-200/80 bg-white px-2.5 py-1.5 text-xs text-zinc-600 transition hover:bg-zinc-50 cursor-pointer"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                <span className="truncate">{currentGroup.name} AI</span>
              </span>
              <Badge variant={isCurrentGroupAiConfigured ? "ai" : "muted"}>
                {isCurrentGroupAiConfigured ? "Gemini" : "Instant"}
              </Badge>
            </button>
          )}
        </div>
      </aside>

      {/* Center Main Workspace */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Mobile/Header Bar */}
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 bg-white px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            {/* Mobile Group & Person Selectors */}
            <select
              aria-label="Select group"
              value={selectedView}
              onChange={(e) => setSelectedView(e.target.value)}
              className="rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs font-semibold text-zinc-900 md:hidden"
            >
              <option value="all-major">All P0 &amp; Blocked</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  #{g.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Mobile acting as"
              value={activeMember.id}
              onChange={(e) => selectActiveMember(e.target.value)}
              className="rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs font-medium text-zinc-700 md:hidden"
            >
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  @{m.name}
                </option>
              ))}
            </select>

            <div className="hidden md:block">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight text-zinc-900">
                  {isGlobalMajorView
                    ? "Release Radar · P0 & Blocked"
                    : currentGroup?.name ?? "No Groups"}
                </h2>
                <span className="text-xs text-zinc-400">
                  {openTasks.length} open
                </span>
              </div>
              <p className="text-xs text-zinc-500">
                {isGlobalMajorView
                  ? "Every P0 item and blocked task across engineering squads in one view."
                  : currentGroup?.description || "Dev tasks, bugs, branches, and @ai standup"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative hidden sm:block">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter tasks, branches..."
                className="h-7.5 w-40 rounded-lg border border-zinc-200 bg-zinc-50 pl-7 pr-2.5 text-xs text-zinc-800 placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:outline-none"
              />
            </div>

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setMobileThreadOpen((v) => !v)}
              className="lg:hidden"
            >
              <MessageSquare className="h-3.5 w-3.5 text-indigo-600" />
              Group @ai
            </Button>
          </div>
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          <div className="mx-auto max-w-3xl space-y-4">
            {/* Quick-Capture Command Bar */}
            <form
              onSubmit={handleQuickAdd}
              className="rounded-xl border border-zinc-200 bg-white p-2.5 shadow-2xs focus-within:border-zinc-400"
            >
              <div className="flex items-center gap-2">
                <Plus className="h-4 w-4 shrink-0 text-zinc-400" />
                <input
                  ref={quickInputRef}
                  type="text"
                  value={quickInput}
                  onChange={(e) => setQuickInput(e.target.value)}
                  placeholder='Add dev task... e.g. "Fix webhook 500 !bug !p0 branch:fix/webhook" (press /)'
                  className="h-8 min-w-0 flex-1 bg-transparent text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={!quickInput.trim() || creatingTask || !currentGroup}
                >
                  Add Task
                </Button>
              </div>

              {taskError && (
                <p className="mt-1.5 text-xs text-rose-600">{taskError}</p>
              )}

              {/* 1-Click Toggles + Live Parsed Preview */}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setForceMajor((v) => !v)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                      forceMajor || parsedPreview.isMajor
                        ? "border-amber-300 bg-amber-50 text-amber-800"
                        : "border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100"
                    )}
                  >
                    <Anchor className="h-3 w-3" />
                    P0 / Major
                  </button>

                  <select
                    aria-label="Task kind"
                    value={quickKind || parsedPreview.kind}
                    onChange={(e) =>
                      setQuickKind(e.target.value as TaskKind)
                    }
                    className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] font-medium text-zinc-700 focus:outline-none cursor-pointer"
                  >
                    <option value="feature">Type: Feature</option>
                    <option value="bug">Type: Bug</option>
                    <option value="hotfix">Type: Hotfix</option>
                    <option value="qa">Type: QA</option>
                    <option value="chore">Type: Chore</option>
                  </select>

                  <div className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] font-medium text-zinc-600 focus-within:border-zinc-400">
                    <GitBranch className="h-3 w-3 text-zinc-400" />
                    <input
                      type="text"
                      aria-label="Git branch or PR (optional)"
                      value={quickBranch}
                      onChange={(e) => setQuickBranch(e.target.value)}
                      placeholder={
                        parsedPreview.branch
                          ? parsedPreview.branch
                          : "branch/PR..."
                      }
                      className="w-24 bg-transparent font-mono text-[11px] text-zinc-700 placeholder:text-zinc-400 focus:outline-none"
                    />
                  </div>

                  <select
                    aria-label="Task owner"
                    value={quickAssignee || parsedPreview.assigneeId || ""}
                    onChange={(e) => setQuickAssignee(e.target.value)}
                    className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] font-medium text-zinc-700 focus:outline-none cursor-pointer"
                  >
                    <option value="">Owner: {activeMember.name} (you)</option>
                    {currentGroupMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        Owner: {m.name}
                      </option>
                    ))}
                  </select>

                  <div className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] font-medium text-zinc-600 hover:bg-zinc-100">
                    <Calendar className="h-3 w-3 text-zinc-400" />
                    <input
                      type="date"
                      aria-label="Due date (optional)"
                      value={quickDue ?? parsedPreview.dueDate ?? ""}
                      onChange={(e) =>
                        setQuickDue(e.target.value ? e.target.value : null)
                      }
                      className="bg-transparent text-[11px] text-zinc-700 focus:outline-none cursor-pointer"
                    />
                    {(quickDue ?? parsedPreview.dueDate) && (
                      <button
                        type="button"
                        aria-label="Clear optional date"
                        onClick={() => setQuickDue(null)}
                        className="ml-0.5 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                {(parsedPreview.groupId ||
                  parsedPreview.dueDate ||
                  parsedPreview.assigneeId ||
                  parsedPreview.branch ||
                  parsedPreview.kind !== "feature") && (
                  <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
                    {parsedPreview.kind !== "feature" && (
                      <Badge variant="ai">!{parsedPreview.kind}</Badge>
                    )}
                    {parsedPreview.branch && (
                      <Badge variant="muted" className="font-mono">
                        {parsedPreview.branch}
                      </Badge>
                    )}
                    {parsedPreview.groupId && (
                      <Badge variant="default">
                        #
                        {
                          groups.find((g) => g.id === parsedPreview.groupId)
                            ?.slug
                        }
                      </Badge>
                    )}
                    {parsedPreview.dueDate && (
                      <Badge variant="muted">
                        {formatShortDate(parsedPreview.dueDate)}
                      </Badge>
                    )}
                  </div>
                )}
              </div>
            </form>

            {/* Never-Miss Major Anchor Strip */}
            <MajorAnchorStrip
              majorTasks={openMajorTasks}
              groups={groups}
              members={isGlobalMajorView ? members : currentGroupMembers}
              showGroupLabel={isGlobalMajorView}
              onStatusChange={(id, status) => handleUpdateTask(id, { status })}
              onAskAiAboutTask={handleAskAiAboutTask}
            />

            {/* Filter Chips */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "all", label: "All Open" },
                    { id: "major", label: "P0 / Major" },
                    { id: "bugs", label: "Bugs & Hotfixes" },
                    { id: "blocked", label: "Blocked" },
                    { id: "mine", label: `Mine (${activeMember?.name ?? ""})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilterMode(tab.id)}
                    className={cn(
                      "rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer",
                      filterMode === tab.id
                        ? "bg-zinc-900 text-white"
                        : "border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100"
                    )}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Open Task List */}
            <div className="space-y-2">
              {openTasks.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-200 bg-white/70 p-8 text-center">
                  <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-500" />
                  <p className="mt-2 text-sm font-medium text-zinc-800">
                    No tasks yet
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-500">
                    Add a feature, bug, or hotfix above, or tell{" "}
                    <code className="font-mono">@ai</code> in the dev thread:{" "}
                    <code className="font-mono">
                      add Fix auth 401 !bug branch:fix/auth
                    </code>
                    .
                  </p>
                </div>
              ) : (
                openTasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    group={groups.find((g) => g.id === task.groupId)}
                    members={isGlobalMajorView ? members : currentGroupMembers}
                    showGroupBadge={isGlobalMajorView}
                    onUpdate={handleUpdateTask}
                    onDelete={handleDeleteTask}
                    onAskAi={handleAskAiAboutTask}
                  />
                ))
              )}
            </div>

            {/* Completed Tasks Collapsible */}
            {doneTasks.length > 0 && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setShowDone((v) => !v)}
                  className="flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-800 cursor-pointer"
                >
                  {showDone ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  Completed ({doneTasks.length})
                </button>
                {showDone && (
                  <div className="mt-2 space-y-2">
                    {doneTasks.map((task) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        group={groups.find((g) => g.id === task.groupId)}
                        members={
                          isGlobalMajorView ? members : currentGroupMembers
                        }
                        showGroupBadge={isGlobalMajorView}
                        onUpdate={handleUpdateTask}
                        onDelete={handleDeleteTask}
                        onAskAi={handleAskAiAboutTask}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Right Group People + @ai Thread (Desktop Docked or Floating Draggable) */}
      {currentGroup && activeMember && !chatMinimized && (
        <div
          ref={chatBoxRef}
          style={
            chatFloating
              ? { left: chatPos.x, top: chatPos.y }
              : undefined
          }
          className={cn(
            chatFloating
              ? "fixed z-40 h-[540px] max-h-[82vh] w-[380px] max-w-[calc(100vw-24px)] overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl"
              : "hidden w-88 shrink-0 lg:block xl:w-96"
          )}
        >
          <GroupThread
            group={currentGroup}
            members={currentGroupMembers}
            allMembers={members}
            activeMember={activeMember}
            messages={currentGroupMessages}
            aiConfigured={isCurrentGroupAiConfigured}
            sending={sendingMsg}
            errorMsg={threadError}
            isFloating={chatFloating}
            onDock={() => setChatFloating(false)}
            onMinimize={() => setChatMinimized(true)}
            onHeaderPointerDown={handleChatHeaderPointerDown}
            onSendMessage={handleSendMessage}
            onPromoteToMajorTask={handlePromoteMessageToMajor}
            onDeleteMessage={handleDeleteMessage}
            onClearThread={handleClearThread}
            onToggleMember={handleToggleGroupMember}
            onAddNewMemberToGroup={handleAddNewMemberToGroup}
            onDeleteMember={handleDeleteMember}
            onRegenerateInvite={handleRegenerateInvite}
            pendingInvites={currentGroupInvites}
            onInviteIdentifier={handleInviteIdentifier}
            onCancelInvite={handleCancelInvite}
            onOpenAiSettings={() => {
              setSettingsFeedback(null);
              setShowSettings(true);
            }}
          />
        </div>
      )}

      {/* Minimized AI Chat Pill */}
      {currentGroup && activeMember && chatMinimized && (
        <button
          type="button"
          onClick={() => setChatMinimized(false)}
          className="fixed bottom-4 right-4 z-40 hidden items-center gap-2 rounded-full border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-900 shadow-lg transition hover:border-indigo-300 hover:shadow-xl lg:inline-flex cursor-pointer"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 text-white">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <span>{currentGroup.name} Thread</span>
          {sendingMsg ? (
            <span className="text-[11px] text-indigo-600 animate-pulse">
              typing...
            </span>
          ) : (
            <span className="rounded-full bg-zinc-100 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-600">
              {currentGroupMessages.length}
            </span>
          )}
          <Maximize2 className="h-3.5 w-3.5 text-zinc-400" />
        </button>
      )}

      {/* Mobile / Tablet Group Thread Drawer */}
      {mobileThreadOpen && currentGroup && activeMember && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/25 lg:hidden">
          <div className="relative flex h-full w-full max-w-sm flex-col bg-white shadow-xl">
            <button
              type="button"
              aria-label="Close thread"
              onClick={() => setMobileThreadOpen(false)}
              className="absolute right-3 top-3 z-10 rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
            <GroupThread
              group={currentGroup}
              members={currentGroupMembers}
              allMembers={members}
              activeMember={activeMember}
              messages={currentGroupMessages}
              aiConfigured={isCurrentGroupAiConfigured}
              sending={sendingMsg}
              errorMsg={threadError}
              onSendMessage={handleSendMessage}
              onPromoteToMajorTask={handlePromoteMessageToMajor}
              onDeleteMessage={handleDeleteMessage}
              onClearThread={handleClearThread}
              onToggleMember={handleToggleGroupMember}
              onAddNewMemberToGroup={handleAddNewMemberToGroup}
              onDeleteMember={handleDeleteMember}
              onRegenerateInvite={handleRegenerateInvite}
              pendingInvites={currentGroupInvites}
              onInviteIdentifier={handleInviteIdentifier}
              onCancelInvite={handleCancelInvite}
              onOpenAiSettings={() => {
                setSettingsFeedback(null);
                setShowSettings(true);
              }}
            />
          </div>
        </div>
      )}

      {/* Zero-Friction Quick Sign In Gate */}
      {needsLogin && (
        <QuickLoginGate
          members={members}
          invitedGroup={invitedGroup}
          inviteInvalid={Boolean(pendingInviteCode && !invitedGroup)}
          initialEmail={initialInviteIdentifier}
          onPickExisting={(id) => void handlePickExistingOnLogin(id)}
          onJoinByName={handleJoinByName}
        />
      )}

      {/* Signed-in User Group Invite Prompt */}
      {!needsLogin && pendingInviteCode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                  <Link2 className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900">
                    {invitedGroup
                      ? `Join ${invitedGroup.name}`
                      : "Invalid Invite Link"}
                  </h3>
                  <p className="text-xs text-zinc-500">
                    {invitedGroup
                      ? `Signed in as ${activeMember.name}`
                      : "This invite link is invalid or expired."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={clearInviteUrl}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {invitedGroup ? (
              <>
                <p className="mt-3 text-xs text-zinc-600">
                  {(groupMembers[invitedGroup.id] ?? []).includes(
                    activeMember.id
                  )
                    ? `You are already a member of ${invitedGroup.name}.`
                    : `Join ${invitedGroup.name} (#${invitedGroup.slug}) as ${activeMember.name}?`}
                </p>
                {inviteError && (
                  <p className="mt-2 text-xs text-rose-600">{inviteError}</p>
                )}
                <div className="mt-4 flex items-center justify-between gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={handleSwitchUser}
                  >
                    Switch User
                  </Button>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={clearInviteUrl}
                    >
                      Dismiss
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={joiningInvite}
                      onClick={() => void handleAcceptInviteAsCurrentUser()}
                    >
                      {joiningInvite
                        ? "Joining..."
                        : (groupMembers[invitedGroup.id] ?? []).includes(
                              activeMember.id
                            )
                          ? `Open ${invitedGroup.name}`
                          : `Join ${invitedGroup.name}`}
                    </Button>
                  </div>
                </div>
              </>
            ) : (
              <div className="mt-4 flex justify-end">
                <Button type="button" size="sm" onClick={clearInviteUrl}>
                  Close
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Optional Per-Group Gemini API Key Modal */}
      {showSettings && currentGroup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                  <KeyRound className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900">
                    {currentGroup.name} — AI Settings
                  </h3>
                  <p className="text-xs text-zinc-500">
                    Current mode:{" "}
                    <strong>
                      {isCurrentGroupAiConfigured
                        ? "Gemini LLM Connected"
                        : "Instant Built-in Smart AI"}
                    </strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-zinc-600">
              A <strong>free Gemini API key</strong> saved here works{" "}
              <strong>only inside {currentGroup.name}</strong>. Other groups
              stay on built-in Instant AI unless a member adds a key for them.
            </p>
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 underline underline-offset-2"
            >
              Get a free Gemini API key at Google AI Studio →
            </a>

            <form onSubmit={handleSaveSettings} className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700">
                  Gemini API Key for {currentGroup.name} (optional)
                </label>
                <input
                  type="password"
                  value={geminiKeyDraft}
                  onChange={(e) => setGeminiKeyDraft(e.target.value)}
                  placeholder={
                    isCurrentGroupAiConfigured
                      ? "Saved for this group (enter new key to replace)"
                      : "AIza..."
                  }
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs focus:border-zinc-400 focus:outline-none"
                />
              </div>

              {settingsFeedback && (
                <p
                  className={cn(
                    "rounded-lg px-2.5 py-1.5 text-xs",
                    settingsFeedback.ok
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-amber-50 text-amber-800"
                  )}
                >
                  {settingsFeedback.detail}
                </p>
              )}

              <div className="flex items-center justify-between gap-2">
                <div>
                  {isCurrentGroupAiConfigured && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={savingSettings}
                      onClick={handleClearGeminiKey}
                      className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                    >
                      Clear Key
                    </Button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowSettings(false)}
                  >
                    Close
                  </Button>
                  <Button type="submit" size="sm" disabled={savingSettings}>
                    {savingSettings
                      ? "Testing & Saving..."
                      : isCurrentGroupAiConfigured && !geminiKeyDraft.trim()
                        ? "Test Saved Key"
                        : "Save & Test"}
                  </Button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
