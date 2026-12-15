import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json(
    { error: "Single-group workspace: creating extra groups is disabled." },
    { status: 403 }
  );
}
