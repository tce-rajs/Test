"use client";

import { useState } from "react";
import { ArrowRight, Link2, Shield, Terminal, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn, getMemberColorClasses } from "@/lib/utils";
import type { Group, Member } from "@/types";

interface QuickLoginGateProps {
  members: Member[];
  invitedGroup?: Group | null;
  inviteInvalid?: boolean;
  initialEmail?: string | null;
  onPickExisting: (memberId: string) => void;
  onJoinByName: (name: string, role: string, email?: string) => Promise<void>;
}

export function QuickLoginGate({
  members,
  invitedGroup,
  inviteInvalid,
  initialEmail,
  onPickExisting,
  onJoinByName,
}: QuickLoginGateProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState(initialEmail ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onJoinByName(
        name.trim(),
        "",
        email.trim() || undefined
      );
      setName("");
      setEmail("");
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : "Only the team Admin can add new users."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/35 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-900 text-white">
            <Terminal className="h-4.5 w-4.5" />
          </div>
          <div>
            <h2 className="text-base font-semibold tracking-tight text-zinc-900">
              {invitedGroup ? `Join ${invitedGroup.name}` : "Sign In to DevBoard"}
            </h2>
            <p className="text-xs text-zinc-500">
              Pick your team profile below. New users are added by the Admin.
            </p>
          </div>
        </div>

        {invitedGroup && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-indigo-200/80 bg-indigo-50/70 px-3 py-2 text-xs text-indigo-800">
            <Link2 className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
            <span>
              Joining <strong>{invitedGroup.name}</strong>
            </span>
          </div>
        )}

        {inviteInvalid && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            That invite link is invalid or expired. Pick your profile below.
          </div>
        )}

        {members.length > 0 && (
          <div className="mt-5">
            <p className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-zinc-600">
              <UserCheck className="h-3.5 w-3.5" />
              Team profiles
            </p>
            <div className="flex flex-wrap gap-1.5">
              {members.map((m) => {
                const mc = getMemberColorClasses(m.color);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onPickExisting(m.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition cursor-pointer",
                      m.isAdmin
                        ? "border-indigo-200 bg-indigo-50/60 text-indigo-900 hover:border-indigo-300 hover:bg-indigo-100/70"
                        : "border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-zinc-300 hover:bg-zinc-100"
                    )}
                  >
                    <span
                      className={cn(
                        "flex h-4.5 w-4.5 items-center justify-center rounded-full border text-[9px] font-semibold",
                        mc.avatar
                      )}
                    >
                      {m.initials}
                    </span>
                    <span>{m.name}</span>
                    {m.isAdmin ? (
                      <span className="inline-flex items-center gap-0.5 rounded bg-indigo-600 px-1.5 py-0.2 text-[9px] font-semibold text-white">
                        <Shield className="h-2.5 w-2.5" />
                        Admin
                      </span>
                    ) : m.role ? (
                      <span className="text-[10px] text-zinc-400">
                        ({m.role})
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="mt-5 space-y-3 border-t border-zinc-100 pt-4"
        >
          <p className="text-[11px] font-medium text-zinc-500">
            Invited by Gmail or User ID? Enter it to claim your spot:
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name..."
              className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none"
            />
            <input
              type="text"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Gmail or ID (optional)"
              className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none"
            />
          </div>

          {error && <p className="text-xs text-rose-600">{error}</p>}

          <Button
            type="submit"
            disabled={!name.trim() || submitting}
            className="w-full justify-center"
          >
            {submitting ? "Checking..." : "Sign In"}
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </form>
      </div>
    </div>
  );
}
