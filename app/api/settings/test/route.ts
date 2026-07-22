import { NextResponse } from "next/server";
import { getSetting } from "@/lib/settings";
import { GROQ_BASE_URL } from "@/lib/providers/groq";

export const runtime = "nodejs";

/** POST { provider: "groq" } — cheap authenticated call to verify the key. */
export async function POST(request: Request) {
  const { provider } = (await request.json()) as { provider?: string };

  if (provider === "groq") {
    const key = getSetting("groq_api_key");
    if (!key) return NextResponse.json({ ok: false, error: "No Groq API key saved" });
    try {
      const res = await fetch(`${GROQ_BASE_URL}/models`, {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (!res.ok) {
        return NextResponse.json({ ok: false, error: `Groq responded ${res.status}` });
      }
      return NextResponse.json({ ok: true });
    } catch (err) {
      return NextResponse.json({
        ok: false,
        error: err instanceof Error ? err.message : "Network error",
      });
    }
  }

  return NextResponse.json({ ok: false, error: `Unknown provider "${provider}"` }, { status: 400 });
}
