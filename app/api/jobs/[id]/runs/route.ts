import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getProvider } from "@/lib/providers";
import { enqueueRun } from "@/lib/queue";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const { id } = await params;
  const job = getDb().prepare("SELECT id FROM jobs WHERE id = ?").get(id);
  if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });

  const { provider } = (await request.json()) as { provider?: string };
  const impl = provider ? getProvider(provider) : undefined;
  if (!impl) {
    return NextResponse.json({ error: `Unknown provider "${provider}"` }, { status: 400 });
  }
  if (!impl.isConfigured()) {
    return NextResponse.json(
      { error: `${impl.label} is not configured — add its API key in Settings` },
      { status: 400 }
    );
  }

  const runId = enqueueRun(id, impl.id);
  return NextResponse.json({ runId }, { status: 201 });
}
