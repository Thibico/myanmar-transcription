import { NextResponse } from "next/server";
import { getDb, type RunRow } from "@/lib/db";
import { runCleanup } from "@/lib/postprocess/cleanup";
import { runTranslate } from "@/lib/postprocess/translate";

export const runtime = "nodejs";
// Long transcripts run many batches; allow well past the default.
export const maxDuration = 800;

type Params = { params: Promise<{ id: string }> };

/**
 * POST { action: "cleanup" | "translate" } — populates the editorial layer.
 * Always user-triggered; nothing here runs automatically after a transcription.
 */
export async function POST(request: Request, { params }: Params) {
  const { id } = await params;
  const run = getDb().prepare("SELECT * FROM runs WHERE id = ?").get(id) as RunRow | undefined;
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  if (run.status !== "done") {
    return NextResponse.json(
      { error: "Run has not finished transcribing yet" },
      { status: 400 }
    );
  }

  const { action } = (await request.json()) as { action?: string };
  if (action !== "cleanup" && action !== "translate") {
    return NextResponse.json(
      { error: `action must be "cleanup" or "translate"` },
      { status: 400 }
    );
  }

  try {
    const updated = action === "cleanup" ? await runCleanup(id) : await runTranslate(id);
    return NextResponse.json({ ok: true, updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Post-processing failed" },
      { status: 500 }
    );
  }
}
