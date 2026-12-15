import { NextResponse } from "next/server";
import { createGroup } from "@/lib/db";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      name?: string;
      description?: string;
      color?: string;
      memberIds?: string[];
      createdById?: string | null;
    };
    if (!body.name || !body.name.trim()) {
      return NextResponse.json(
        { error: "Group name is required" },
        { status: 400 }
      );
    }
    const result = createGroup({
      name: body.name,
      description: body.description,
      color: body.color,
      memberIds: body.memberIds,
      createdById: body.createdById,
    });
    return NextResponse.json(
      { group: result.group, memberIds: result.memberIds },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/groups failed:", err);
    return NextResponse.json(
      { error: "Failed to create group" },
      { status: 500 }
    );
  }
}
