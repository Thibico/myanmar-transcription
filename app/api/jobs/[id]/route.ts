import { NextResponse } from "next/server";
import fs from "node:fs";
import { getDb, type JobRow, type RunRow } from "@/lib/db";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { id } = await params;
  const db = getDb();
  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
  if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });

  const runs = db
    .prepare("SELECT * FROM runs WHERE job_id = ? ORDER BY created_at ASC")
    .all(id) as RunRow[];
  const segments = runs.length
    ? db
        .prepare(
          `SELECT * FROM segments WHERE run_id IN (${runs.map(() => "?").join(",")})
           ORDER BY idx ASC`
        )
        .all(...runs.map((r) => r.id))
    : [];

  return NextResponse.json({ job, runs, segments });
}

export async function DELETE(_request: Request, { params }: Params) {
  const { id } = await params;
  const db = getDb();
  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
  if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });

  db.prepare("DELETE FROM jobs WHERE id = ?").run(id); // runs/segments cascade
  try {
    fs.unlinkSync(job.path);
  } catch {
    // file already gone — nothing to clean up
  }
  return NextResponse.json({ ok: true });
}
