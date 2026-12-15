import { NextResponse } from "next/server";
import { queryGemini } from "@/lib/ai-responder";
import {
  getGroupGeminiApiKey,
  getWorkspaceSnapshot,
  setGroupGeminiApiKey,
  setGroupGeminiModel,
} from "@/lib/db";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      groupId?: string;
      geminiApiKey?: string;
      clearKey?: boolean;
      testConnection?: boolean;
    };

    const groupId = body.groupId?.trim();
    if (!groupId) {
      return NextResponse.json(
        { error: "groupId is required" },
        { status: 400 }
      );
    }

    const snap = await getWorkspaceSnapshot();
    const group = snap.groups.find((g) => g.id === groupId);
    if (!group) {
      return NextResponse.json({ error: "Group not found" }, { status: 404 });
    }

    if (body.clearKey) {
      await setGroupGeminiApiKey(groupId, "");
      await setGroupGeminiModel(groupId, "");
    } else if (body.geminiApiKey && body.geminiApiKey.trim()) {
      await setGroupGeminiApiKey(groupId, body.geminiApiKey.trim());
      await setGroupGeminiModel(groupId, "");
    }

    const activeKey = await getGroupGeminiApiKey(groupId);
    let testStatus: { ok: boolean; detail: string } | undefined;

    if (body.testConnection && activeKey) {
      const res = await queryGemini({
        apiKey: activeKey,
        groupId,
        groupName: group.name,
        groupDescription: group.description,
        query: "Reply with OK in 2 words.",
        groupTasks: [],
        members: [],
        recentMessages: [],
      });
      testStatus = res.text
        ? {
            ok: true,
            detail: `Gemini connected for ${group.name} (${res.model ?? "auto"}).`,
          }
        : {
            ok: false,
            detail:
              res.error ||
              "Gemini API check failed (using Instant AI fallback).",
          };
    }

    return NextResponse.json({
      groupId,
      aiConfigured: Boolean(activeKey),
      testStatus,
    });
  } catch (err) {
    console.error("POST /api/settings failed:", err);
    return NextResponse.json(
      { error: "Failed to save settings" },
      { status: 500 }
    );
  }
}
