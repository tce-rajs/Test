"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Bot,
  Check,
  Copy,
  Eraser,
  Flag,
  GripHorizontal,
  Link2,
  Mail,
  Minus,
  PanelRight,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { FormattedMessage } from "@/components/FormattedMessage";
import { Badge } from "@/components/ui/badge";
import { cn, formatRelativeTime, getMemberColorClasses } from "@/lib/utils";
import type { Group, GroupInvite, GroupMessage, Member } from "@/types";

interface GroupThreadProps {
  group: Group;
  members: Member[];
  allMembers?: Member[];
  activeMember: Member;
  messages: GroupMessage[];
  aiConfigured: boolean;
  sending: boolean;
  errorMsg?: string | null;
  onSendMessage: (content: string, askAi: boolean) => Promise<void>;
  onPromoteToMajorTask: (message: GroupMessage) => Promise<void>;
  onDeleteMessage: (messageId: string) => Promise<void>;
  onClearThread: () => Promise<void>;
  onToggleMember?: (memberId: string, inGroup: boolean) => Promise<void>;
  onAddNewMemberToGroup?: (name: string, role: string) => Promise<void>;
  onDeleteMember?: (memberId: string) => Promise<void>;
  onRegenerateInvite?: (groupId: string) => Promise<void>;
  pendingInvites?: GroupInvite[];
  onInviteIdentifier?: (identifier: string, role: string) => Promise<void>;
  onCancelInvite?: (inviteId: string) => Promise<void>;
  onOpenAiSettings?: () => void;
  isFloating?: boolean;
  onDock?: () => void;
  onMinimize?: () => void;
  onHeaderPointerDown?: (e: React.PointerEvent<HTMLDivElement>) => void;
}

const QUICK_AI_PROMPTS = [
  { label: "Release ready?", text: "@ai are we release ready?" },
  { label: "Bugs & hotfixes", text: "@ai list open bugs and hotfixes" },
  { label: "Dev standup", text: "@ai give a dev standup table" },
  { label: "What's next?", text: "@ai what should I ship next?" },
];

export function GroupThread({
  group,
  members,
  allMembers,
  activeMember,
  messages,
  aiConfigured,
  sending,
  errorMsg,
  onSendMessage,
  onPromoteToMajorTask,
  onDeleteMessage,
  onClearThread,
  onToggleMember,
  onAddNewMemberToGroup,
  onDeleteMember,
  onRegenerateInvite,
  pendingInvites = [],
  onInviteIdentifier,
  onCancelInvite,
  onOpenAiSettings,
  isFloating = false,
  onDock,
  onMinimize,
  onHeaderPointerDown,
}: GroupThreadProps) {
  const [draft, setDraft] = useState("");
  const [askAiMode, setAskAiMode] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [resettingInvite, setResettingInvite] = useState(false);
  const [showMembersPopover, setShowMembersPopover] = useState(false);
  const [newPersonName, setNewPersonName] = useState("");
  const [newPersonRole, setNewPersonRole] = useState("");
  const [addingPerson, setAddingPerson] = useState(false);
  const [inviteIdentifierInput, setInviteIdentifierInput] = useState("");
  const [inviteRoleInput, setInviteRoleInput] = useState("");
  const [invitingIdent, setInvitingIdent] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, sending, group.id]);

  // Auto-resize textarea cleanly up to 4 lines
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 96)}px`;
  }, [draft]);

  // Detect @mention query at the end of the draft
  const mentionMatch = draft.match(/(?:^|\s)@([a-z0-9-_]*)$/i);
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null;
  const mentionOptions =
    mentionQuery !== null
      ? [
          { id: "ai", label: "@ai", sub: "Ask Dev AI" },
          ...members.map((m) => ({
            id: m.id,
            label: `@${m.name}`,
            sub: m.role || (m.isAdmin ? "Admin" : ""),
          })),
        ].filter((opt) =>
          opt.label.slice(1).toLowerCase().startsWith(mentionQuery)
        )
      : [];

  const insertMention = (label: string) => {
    const next = draft.replace(/(^|\s)@([a-z0-9-_]*)$/i, `$1${label} `);
    setDraft(next);
    textareaRef.current?.focus();
  };

  const submitCurrent = async () => {
    const trimmed = draft.trim();
    if (!trimmed || sending) return;
    setDraft("");
    await onSendMessage(trimmed, askAiMode);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCurrent();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Tab" && mentionOptions.length > 0) {
      e.preventDefault();
      insertMention(mentionOptions[0].label);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submitCurrent();
    }
  };

  const handleCopy = async (msg: GroupMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedId(msg.id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === msg.id ? null : prev));
      }, 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCopyInvite = async () => {
    if (!group.inviteCode) return;
    const url = `${window.location.origin}/?invite=${encodeURIComponent(group.inviteCode)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 1800);
    } catch {
      // fallback prompt if clipboard blocked
      window.prompt(`Copy invite link for ${group.name}:`, url);
    }
  };

  return (
    <aside
      className={cn(
        "flex h-full flex-col bg-white",
        !isFloating && "border-l border-zinc-200/80"
      )}
    >
      {/* Header (drag handle on desktop) */}
      <div
        onPointerDown={(e) => {
          const target = e.target as HTMLElement;
          if (target.closest("button, a, input, select, textarea")) return;
          onHeaderPointerDown?.(e);
        }}
        title={
          onHeaderPointerDown ? "Drag header to move chat window" : undefined
        }
        className={cn(
          "flex items-start justify-between gap-2 border-b border-zinc-200/80 px-4 py-3 select-none",
          onHeaderPointerDown && "cursor-grab active:cursor-grabbing"
        )}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {onHeaderPointerDown && (
              <GripHorizontal className="hidden h-3.5 w-3.5 shrink-0 text-zinc-300 lg:block" />
            )}
            <h2 className="truncate text-sm font-semibold text-zinc-900">
              {group.name} Thread
            </h2>
            <button
              type="button"
              onClick={onOpenAiSettings}
              title="Configure Free Gemini API key"
              className="cursor-pointer"
            >
              <Badge variant="ai" className="gap-1 hover:bg-indigo-100">
                <Sparkles className="h-2.5 w-2.5" />
                {aiConfigured ? "@ai Gemini" : "Connect Free Gemini"}
              </Badge>
            </button>
          </div>
          <div className="relative mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
            <Users className="h-3 w-3 shrink-0" />
            {members.length === 0 ? (
              <span className="text-[10px] text-zinc-400">No members yet</span>
            ) : (
              members.map((m) => {
                const mc = getMemberColorClasses(m.color);
                return (
                  <span
                    key={m.id}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-1.5 py-0.2 text-[10px] font-medium",
                      mc.pill
                    )}
                  >
                    <span className={cn("h-1.5 w-1.5 rounded-full", mc.dot)} />
                    {m.name}
                    {m.isAdmin && (
                      <Shield className="h-2.5 w-2.5 text-indigo-600" />
                    )}
                  </span>
                );
              })
            )}
            {activeMember.isAdmin && (onToggleMember || onAddNewMemberToGroup) && (
              <button
                type="button"
                onClick={() => setShowMembersPopover((v) => !v)}
                title={`Manage members in ${group.name}`}
                className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-zinc-300 px-1.5 py-0.2 text-[10px] font-medium text-zinc-500 hover:border-zinc-400 hover:bg-zinc-50 hover:text-zinc-800 cursor-pointer"
              >
                <Plus className="h-2.5 w-2.5" />
                People
              </button>
            )}
            {activeMember.isAdmin && group.inviteCode && (
              <button
                type="button"
                onClick={() => void handleCopyInvite()}
                title={`Copy invite link for ${group.name}`}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-1.5 py-0.2 text-[10px] font-medium transition cursor-pointer",
                  copiedInvite
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-zinc-200 bg-white text-zinc-600 hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-700"
                )}
              >
                {copiedInvite ? (
                  <Check className="h-2.5 w-2.5" />
                ) : (
                  <Link2 className="h-2.5 w-2.5" />
                )}
                {copiedInvite ? "Copied link" : "Invite"}
              </button>
            )}
          </div>

          {activeMember.isAdmin && showMembersPopover && (
            <div className="mt-2 rounded-xl border border-zinc-200 bg-zinc-50/90 p-2.5 text-xs shadow-sm">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-zinc-800">
                  {group.name} Members
                </span>
                <button
                  type="button"
                  onClick={() => setShowMembersPopover(false)}
                  className="rounded p-0.5 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>

              {group.inviteCode && (
                <div className="mb-2 flex items-center justify-between gap-1.5 rounded-lg border border-zinc-200 bg-white px-2 py-1.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] font-medium text-zinc-500">
                      Share invite link to join {group.name}
                    </p>
                    <p className="truncate font-mono text-[10px] text-zinc-700">
                      /?invite={group.inviteCode}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyInvite()}
                    className="rounded bg-zinc-900 px-2 py-1 text-[10px] font-medium text-white hover:bg-zinc-800 cursor-pointer"
                  >
                    {copiedInvite ? "Copied" : "Copy"}
                  </button>
                  {onRegenerateInvite && (
                    <button
                      type="button"
                      disabled={resettingInvite}
                      onClick={async () => {
                        setResettingInvite(true);
                        try {
                          await onRegenerateInvite(group.id);
                        } finally {
                          setResettingInvite(false);
                        }
                      }}
                      title="Generate new invite link (invalidates old link)"
                      className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40 cursor-pointer"
                    >
                      <RefreshCw
                        className={cn(
                          "h-3 w-3",
                          resettingInvite && "animate-spin"
                        )}
                      />
                    </button>
                  )}
                </div>
              )}

              {onInviteIdentifier && (
                <div className="mb-2 space-y-1.5 rounded-lg border border-zinc-200 bg-white p-2">
                  <p className="text-[10px] font-medium text-zinc-500">
                    Invite by Gmail or User ID
                  </p>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!inviteIdentifierInput.trim() || invitingIdent) return;
                      setInvitingIdent(true);
                      try {
                        await onInviteIdentifier(
                          inviteIdentifierInput.trim(),
                          inviteRoleInput.trim()
                        );
                        setInviteIdentifierInput("");
                        setInviteRoleInput("");
                      } finally {
                        setInvitingIdent(false);
                      }
                    }}
                    className="flex items-center gap-1"
                  >
                    <input
                      type="text"
                      value={inviteIdentifierInput}
                      onChange={(e) => setInviteIdentifierInput(e.target.value)}
                      placeholder="raj@gmail.com or user ID"
                      className="min-w-0 flex-1 rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] focus:border-zinc-400 focus:bg-white focus:outline-none"
                    />
                    <input
                      type="text"
                      value={inviteRoleInput}
                      onChange={(e) => setInviteRoleInput(e.target.value)}
                      placeholder="Role (opt.)"
                      className="w-14 rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] focus:border-zinc-400 focus:bg-white focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!inviteIdentifierInput.trim() || invitingIdent}
                      className="rounded-md bg-indigo-600 px-2 py-1 text-[10px] font-medium text-white hover:bg-indigo-700 disabled:opacity-40 cursor-pointer"
                    >
                      {invitingIdent ? "..." : "Invite"}
                    </button>
                  </form>

                  {pendingInvites.length > 0 && (
                    <div className="space-y-1 pt-1 border-t border-zinc-100">
                      {pendingInvites.map((inv) => {
                        const invitePath = `/?invite=${encodeURIComponent(
                          group.inviteCode
                        )}&id=${encodeURIComponent(inv.identifier)}`;
                        const fullUrl =
                          typeof window !== "undefined"
                            ? `${window.location.origin}${invitePath}`
                            : invitePath;
                        const mailSubject = encodeURIComponent(
                          `Join ${group.name} on DevBoard`
                        );
                        const mailBody = encodeURIComponent(
                          `Hey,\n\nJoin our "${group.name}" group here:\n${fullUrl}\n\n(Enter your Gmail/ID "${inv.identifier}" when signing in.)`
                        );

                        return (
                          <div
                            key={inv.id}
                            className="flex items-center justify-between gap-1 rounded bg-zinc-50 px-1.5 py-1 text-[10px]"
                          >
                            <span className="truncate font-medium text-zinc-700">
                              {inv.identifier}
                              {inv.role ? (
                                <span className="ml-1 text-zinc-400">
                                  ({inv.role})
                                </span>
                              ) : null}
                            </span>
                            <div className="flex shrink-0 items-center gap-1">
                              {inv.identifier.includes("@") && (
                                <a
                                  href={`mailto:${encodeURIComponent(
                                    inv.identifier
                                  )}?subject=${mailSubject}&body=${mailBody}`}
                                  title={`Send invite via email to ${inv.identifier}`}
                                  className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 hover:bg-indigo-100"
                                >
                                  <Mail className="h-2.5 w-2.5" />
                                  Mail
                                </a>
                              )}
                              {onCancelInvite && (
                                <button
                                  type="button"
                                  onClick={() => void onCancelInvite(inv.id)}
                                  title="Cancel pending invite"
                                  className="rounded p-0.5 text-zinc-400 hover:text-rose-600 cursor-pointer"
                                >
                                  <X className="h-2.5 w-2.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {onToggleMember && allMembers && allMembers.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1">
                  {allMembers.map((m) => {
                    const inGroup = members.some((gm) => gm.id === m.id);
                    const mc = getMemberColorClasses(m.color);
                    return (
                      <div
                        key={m.id}
                        className={cn(
                          "inline-flex items-center rounded-full border text-[10px] font-medium transition",
                          inGroup
                            ? mc.pill
                            : "border-zinc-200 bg-white text-zinc-400 hover:text-zinc-700"
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => void onToggleMember(m.id, !inGroup)}
                          title={
                            inGroup
                              ? `Remove ${m.name} from ${group.name}`
                              : `Add ${m.name} to ${group.name}`
                          }
                          className="inline-flex items-center gap-1 py-0.5 pl-2 pr-1.5 cursor-pointer"
                        >
                          <span
                            className={cn(
                              "h-1.5 w-1.5 rounded-full",
                              inGroup ? mc.dot : "bg-zinc-300"
                            )}
                          />
                          {m.name}
                          {inGroup ? " ✓" : " +"}
                        </button>
                        {onDeleteMember && !m.isAdmin && allMembers.length > 1 && (
                          <button
                            type="button"
                            onClick={() => void onDeleteMember(m.id)}
                            title={`Delete ${m.name} from workspace`}
                            aria-label={`Delete ${m.name}`}
                            className="border-l border-current/15 py-0.5 pl-1 pr-1.5 text-zinc-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="h-2.5 w-2.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {onAddNewMemberToGroup && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!newPersonName.trim() || addingPerson) return;
                    setAddingPerson(true);
                    try {
                      await onAddNewMemberToGroup(
                        newPersonName.trim(),
                        newPersonRole.trim()
                      );
                      setNewPersonName("");
                      setNewPersonRole("");
                    } finally {
                      setAddingPerson(false);
                    }
                  }}
                  className="flex items-center gap-1"
                >
                  <input
                    type="text"
                    value={newPersonName}
                    onChange={(e) => setNewPersonName(e.target.value)}
                    placeholder="New person..."
                    className="min-w-0 flex-1 rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] focus:border-zinc-400 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newPersonRole}
                    onChange={(e) => setNewPersonRole(e.target.value)}
                    placeholder="Role"
                    className="w-16 rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] focus:border-zinc-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!newPersonName.trim() || addingPerson}
                    title="Add person to this group"
                    className="flex h-6 items-center gap-0.5 rounded-md bg-zinc-900 px-2 text-[10px] font-medium text-white disabled:opacity-40 cursor-pointer"
                  >
                    <UserPlus className="h-3 w-3" />
                  </button>
                </form>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => void onClearThread()}
              title="Clear group thread"
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
            >
              <Eraser className="h-3.5 w-3.5" />
            </button>
          )}
          {isFloating && onDock && (
            <button
              type="button"
              onClick={onDock}
              title="Dock chat to right panel"
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
            >
              <PanelRight className="h-3.5 w-3.5" />
            </button>
          )}
          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              title="Minimize chat"
              aria-label="Minimize chat"
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 cursor-pointer"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Messages Stream */}
      <div className="flex-1 space-y-2.5 overflow-y-auto px-3.5 py-3">
        {messages.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-200 bg-zinc-50/70 p-4 text-center text-xs text-zinc-500">
            <p className="font-medium text-zinc-700">
              Dev thread for {group.name}
            </p>
            <p className="mt-1 leading-relaxed">
              Coordinate with teammates using{" "}
              <strong className="font-medium text-zinc-700">Team Chat</strong>,
              or keep{" "}
              <strong className="font-medium text-indigo-700">@ai ON</strong>{" "}
              for release readiness, bug triage, standup tables, and{" "}
              <code className="font-mono">!bug</code> /{" "}
              <code className="font-mono">branch:</code> capture.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isAi = msg.authorType === "ai";
            const isSelf = !isAi && msg.authorId === activeMember.id;
            const sender = !isAi
              ? members.find((m) => m.id === msg.authorId)
              : undefined;
            const senderColors = getMemberColorClasses(sender?.color);

            return (
              <div
                key={msg.id}
                className={cn(
                  "flex flex-col",
                  isSelf ? "items-end" : "items-start"
                )}
              >
                <div
                  className={cn(
                    "group relative max-w-[92%] rounded-2xl border px-3 py-2 text-xs transition-colors",
                    isAi
                      ? "rounded-bl-sm border-indigo-200/80 bg-indigo-50/60 text-zinc-800"
                      : isSelf
                        ? cn(
                            "rounded-br-sm border-zinc-200 bg-zinc-50/90 text-zinc-900",
                            senderColors.bubbleAccent
                          )
                        : cn(
                            "rounded-bl-sm border-zinc-200/80 bg-white text-zinc-800",
                            senderColors.bubbleAccent
                          )
                  )}
                >
                  <div className="mb-1 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5">
                      {isAi ? (
                        <span className="flex h-4.5 w-4.5 items-center justify-center rounded-md bg-indigo-600 text-white">
                          <Bot className="h-3 w-3" />
                        </span>
                      ) : (
                        <span
                          className={cn(
                            "flex h-4.5 w-4.5 items-center justify-center rounded-full border text-[9px] font-semibold",
                            senderColors.avatar
                          )}
                        >
                          {sender?.initials ??
                            msg.authorName.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                      <span
                        className={cn(
                          "font-semibold",
                          isAi ? "text-zinc-900" : senderColors.nameText
                        )}
                      >
                        {isSelf ? `${msg.authorName} (You)` : msg.authorName}
                      </span>
                      {isAi && msg.meta?.mode && (
                        <span className="rounded bg-indigo-100/80 px-1 py-0.2 text-[10px] font-medium text-indigo-700">
                          {msg.meta.mode === "gemini" ? "Gemini" : "Instant"}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      {!isAi ? (
                        <button
                          type="button"
                          onClick={() => void onPromoteToMajorTask(msg)}
                          title="Turn this message into a Major Task"
                          className="hidden items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 hover:bg-amber-100 group-hover:inline-flex cursor-pointer"
                        >
                          <Flag className="h-2.5 w-2.5" />
                          P0
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleCopy(msg)}
                          title="Copy reply"
                          className="hidden rounded p-0.5 text-zinc-400 hover:bg-indigo-100/70 hover:text-indigo-700 group-hover:inline-flex cursor-pointer"
                        >
                          {copiedId === msg.id ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                      )}

                      {!msg.id.startsWith("opt-") && (
                        <button
                          type="button"
                          onClick={() => void onDeleteMessage(msg.id)}
                          title="Delete message"
                          className="hidden rounded p-0.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 group-hover:inline-flex cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}

                      <span className="text-[10px] text-zinc-400">
                        {formatRelativeTime(msg.createdAt)}
                      </span>
                    </div>
                  </div>

                  <FormattedMessage content={msg.content} />
                </div>
              </div>
            );
          })
        )}

        {sending && (
          <div className="flex items-center gap-2 self-start rounded-2xl rounded-bl-sm border border-indigo-200/60 bg-indigo-50/40 px-3 py-2 text-xs text-indigo-700">
            <Sparkles className="h-3.5 w-3.5 animate-pulse" />
            <span>Dev AI is typing...</span>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {errorMsg}
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Quick AI Prompt Chips + Input */}
      <div className="border-t border-zinc-200/80 bg-zinc-50/50 p-3">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {QUICK_AI_PROMPTS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              disabled={sending}
              onClick={() => onSendMessage(chip.text, true)}
              className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-600 transition hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="h-2.5 w-2.5 text-indigo-500" />
              {chip.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="relative">
          {/* @mention autocomplete popup */}
          {mentionOptions.length > 0 && (
            <div className="absolute bottom-full left-0 right-0 z-20 mb-1.5 rounded-xl border border-zinc-200 bg-white p-1 shadow-lg">
              {mentionOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => insertMention(opt.label)}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-indigo-50 cursor-pointer"
                >
                  <span className="font-semibold text-zinc-900">
                    {opt.label}
                  </span>
                  <span className="text-[11px] text-zinc-400">{opt.sub}</span>
                </button>
              ))}
            </div>
          )}

          <div className="flex items-end gap-1.5 rounded-xl border border-zinc-200 bg-white p-1.5 shadow-2xs focus-within:border-zinc-400">
            <button
              type="button"
              onClick={() => setAskAiMode((v) => !v)}
              title={
                askAiMode
                  ? "@ai ON: AI replies to every message here"
                  : "Team Chat: Human chat only unless you tag @ai"
              }
              className={cn(
                "flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-medium transition-colors cursor-pointer",
                askAiMode
                  ? "bg-indigo-600 text-white"
                  : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
              )}
            >
              <Sparkles className="h-3 w-3" />
              {askAiMode ? "@ai ON" : "Team Chat"}
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                askAiMode
                  ? `Ask @ai or type @ to mention...`
                  : `Message ${group.name} as ${activeMember.name} (@ai to ask AI)`
              }
              className="max-h-24 min-h-7 min-w-0 flex-1 resize-none bg-transparent px-1 py-1 text-xs leading-snug text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
            />

            <button
              type="submit"
              disabled={!draft.trim() || sending}
              aria-label="Send message"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white transition hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-1.5 flex items-center justify-between px-1 text-[10px] text-zinc-400">
            <span>Enter to send · Shift+Enter newline · @ to tag</span>
            <span>Synced live</span>
          </p>
        </form>
      </div>
    </aside>
  );
}
