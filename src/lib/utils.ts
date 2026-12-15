import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatShortDate(isoDate: string | null): string {
  if (!isoDate) return "";
  const today = new Date();
  const todayStr = toLocalISODate(today);
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const tomorrowStr = toLocalISODate(tomorrow);

  if (isoDate === todayStr) return "Today";
  if (isoDate === tomorrowStr) return "Tomorrow";

  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function toLocalISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isOverdue(isoDate: string | null, status: string): boolean {
  if (!isoDate || status === "done") return false;
  return isoDate < toLocalISODate(new Date());
}

export function isDueToday(isoDate: string | null, status: string): boolean {
  if (!isoDate || status === "done") return false;
  return isoDate === toLocalISODate(new Date());
}

export function formatRelativeTime(isoTimestamp: string): string {
  const diffMs = Date.now() - new Date(isoTimestamp).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export interface MemberColorStyle {
  avatar: string;
  pill: string;
  dot: string;
  nameText: string;
  bubbleAccent: string;
}

const MEMBER_COLOR_MAP: Record<string, MemberColorStyle> = {
  indigo: {
    avatar: "bg-indigo-100 text-indigo-800 border-indigo-200",
    pill: "bg-indigo-50 text-indigo-700 border-indigo-200/80",
    dot: "bg-indigo-500",
    nameText: "text-indigo-700",
    bubbleAccent: "border-l-2 border-l-indigo-400",
  },
  emerald: {
    avatar: "bg-emerald-100 text-emerald-800 border-emerald-200",
    pill: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
    dot: "bg-emerald-500",
    nameText: "text-emerald-700",
    bubbleAccent: "border-l-2 border-l-emerald-400",
  },
  rose: {
    avatar: "bg-rose-100 text-rose-800 border-rose-200",
    pill: "bg-rose-50 text-rose-700 border-rose-200/80",
    dot: "bg-rose-500",
    nameText: "text-rose-700",
    bubbleAccent: "border-l-2 border-l-rose-400",
  },
  amber: {
    avatar: "bg-amber-100 text-amber-800 border-amber-200",
    pill: "bg-amber-50 text-amber-800 border-amber-200/80",
    dot: "bg-amber-500",
    nameText: "text-amber-800",
    bubbleAccent: "border-l-2 border-l-amber-400",
  },
  sky: {
    avatar: "bg-sky-100 text-sky-800 border-sky-200",
    pill: "bg-sky-50 text-sky-700 border-sky-200/80",
    dot: "bg-sky-500",
    nameText: "text-sky-700",
    bubbleAccent: "border-l-2 border-l-sky-400",
  },
  violet: {
    avatar: "bg-violet-100 text-violet-800 border-violet-200",
    pill: "bg-violet-50 text-violet-700 border-violet-200/80",
    dot: "bg-violet-500",
    nameText: "text-violet-700",
    bubbleAccent: "border-l-2 border-l-violet-400",
  },
  teal: {
    avatar: "bg-teal-100 text-teal-800 border-teal-200",
    pill: "bg-teal-50 text-teal-700 border-teal-200/80",
    dot: "bg-teal-500",
    nameText: "text-teal-700",
    bubbleAccent: "border-l-2 border-l-teal-400",
  },
  orange: {
    avatar: "bg-orange-100 text-orange-800 border-orange-200",
    pill: "bg-orange-50 text-orange-700 border-orange-200/80",
    dot: "bg-orange-500",
    nameText: "text-orange-700",
    bubbleAccent: "border-l-2 border-l-orange-400",
  },
  slate: {
    avatar: "bg-zinc-200 text-zinc-700 border-zinc-300",
    pill: "bg-zinc-100 text-zinc-700 border-zinc-200",
    dot: "bg-zinc-500",
    nameText: "text-zinc-800",
    bubbleAccent: "border-l-2 border-l-zinc-400",
  },
};

export function getMemberColorClasses(color?: string | null): MemberColorStyle {
  return MEMBER_COLOR_MAP[color ?? "slate"] ?? MEMBER_COLOR_MAP.slate;
}
