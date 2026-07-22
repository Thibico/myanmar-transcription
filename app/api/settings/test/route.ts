import { NextResponse } from "next/server";
import { getSetting } from "@/lib/settings";
import { getAccessToken, googleConfig } from "@/lib/providers/google";

export const runtime = "nodejs";

/**
 * POST { provider: "google" | "anthropic" } — cheapest authenticated call that
 * proves the credential works, without spending transcription quota.
 */
export async function POST(request: Request) {
  const { provider } = (await request.json()) as { provider?: string };

  if (provider === "google") return testGoogle();
  if (provider === "anthropic") return testAnthropic();

  return NextResponse.json({ ok: false, error: `Unknown provider "${provider}"` }, { status: 400 });
}

async function testGoogle() {
  const { saJson, projectId, region } = googleConfig();
  if (!saJson) {
    // Distinguish "nothing configured" from "configured but the file is unreadable"
    // — otherwise a typo'd path looks identical to an empty setup.
    const path = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    return NextResponse.json({
      ok: false,
      error: path
        ? `Could not read the service-account file at GOOGLE_APPLICATION_CREDENTIALS (${path})`
        : "No service-account JSON saved",
    });
  }
  if (!projectId) {
    return NextResponse.json({
      ok: false,
      error: "No project ID saved, and the service-account JSON has no project_id field",
    });
  }

  try {
    // Minting a token exercises the credential; listing recognizers additionally
    // proves the API is enabled and the region is reachable.
    const token = await getAccessToken(saJson);
    const res = await fetch(
      `https://${region}-speech.googleapis.com/v2/projects/${projectId}/locations/${region}/recognizers`,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      let detail = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(body) as { error?: { message?: string } };
        if (parsed.error?.message) detail = parsed.error.message;
      } catch {
        /* keep the status code */
      }
      return NextResponse.json({ ok: false, error: detail });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({
      ok: false,
      error: err instanceof Error ? err.message : "Network error",
    });
  }
}

async function testAnthropic() {
  const key = getSetting("anthropic_api_key");
  if (!key) return NextResponse.json({ ok: false, error: "No Anthropic API key saved" });

  try {
    const res = await fetch("https://api.anthropic.com/v1/models", {
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
    });
    if (!res.ok) return NextResponse.json({ ok: false, error: `Anthropic responded ${res.status}` });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({
      ok: false,
      error: err instanceof Error ? err.message : "Network error",
    });
  }
}
