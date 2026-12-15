import { NextResponse } from "next/server";
import { getWorkspaceSnapshot } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snapshot = await getWorkspaceSnapshot();
    return NextResponse.json(snapshot);
  } catch (err) {
    console.error("GET /api/workspace failed:", err);
    return NextResponse.json(
      { error: "Failed to load workspace" },
      { status: 500 }
    );
  }
}
