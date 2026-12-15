"use client";

import { useState } from "react";
import { Anchor, ArrowRight, Link2, UserCheck } from "lucide-react";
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
  const [role, setRole] = useState("");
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
        role.trim() || "Member",
        email.trim() || undefined
      );
      setName("");
      setEmail("");
      setRole("");
    } catch {
      setError("Could not join workspace. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/35 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-900 text-white">
            <Anchor className="h-4.5 w-4.5" />
          </div>
          <div>
            <h2 className="text-base font-semibold tracking-tight text-zinc-900">
              {invitedGroup ? `Join ${invitedGroup.name}` : "Quick Sign In"}
            </h2>
            <p className="text-xs text-zinc-500">
              {invitedGroup
                ? `You were invited to ${invitedGroup.name}. Enter your name or pick your profile below.`
                : "Enter your name so tasks and @ai chat know who you are."}
            </p>
          </div>
        </div>

        {invitedGroup && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-indigo-200/80 bg-indigo-50/70 px-3 py-2 text-xs text-indigo-800">
            <Link2 className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
            <span>
              Joining <strong>#{invitedGroup.slug}</strong> ({invitedGroup.name})
            </span>
          </div>
        )}

        {inviteInvalid && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            That invite link is invalid or expired. You can still sign in below.
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-700">
              Your Name
            </label>
            <input
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Prasanna, Raj, Maya..."
              className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-700">
              Gmail or User ID{" "}
              <span className="font-normal text-zinc-400">(optional)</span>
            </label>
            <input
              type="text"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="e.g. raj@gmail.com or raj"
              className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-zinc-400">
              If someone invited your Gmail or ID, entering it auto-joins that group.
            </p>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-700">
              Role <span className="font-normal text-zinc-400">(optional)</span>
            </label>
            <input
              type="text"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="e.g. Backend, Frontend, Mobile, QA, DevOps..."
              className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none"
            />
          </div>

          {error && <p className="text-xs text-rose-600">{error}</p>}

          <Button
            type="submit"
            disabled={!name.trim() || submitting}
            className="w-full justify-center"
          >
            {submitting ? "Entering..." : "Continue"}
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </form>

        {members.length > 0 && (
          <div className="mt-5 border-t border-zinc-100 pt-4">
            <p className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-zinc-500">
              <UserCheck className="h-3.5 w-3.5" />
              Or pick an existing person:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {members.map((m) => {
                const mc = getMemberColorClasses(m.color);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onPickExisting(m.id)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs font-medium text-zinc-700 transition hover:border-zinc-300 hover:bg-zinc-100 cursor-pointer"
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
                    <span className="text-[10px] text-zinc-400">
                      ({m.role})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
