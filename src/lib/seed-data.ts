import type { Group, Member, Task } from "@/types";

export const INITIAL_GROUP: Group = {
  id: "dev-group",
  name: "Dev Team",
  slug: "dev",
  description: "Tasks, bugs, branches, and @ai standup",
  color: "indigo",
  inviteCode: "",
  createdAt: "2026-12-14T13:00:00.000Z",
};

export const INITIAL_MEMBERS: Member[] = [
  {
    id: "you",
    name: "Admin",
    role: "Admin",
    email: null,
    initials: "AD",
    color: "indigo",
    isAdmin: true,
  },
];

export const INITIAL_TASKS: Task[] = [];
