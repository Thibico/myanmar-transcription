import { NextResponse } from "next/server";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getDb, UPLOADS_DIR, type JobRow } from "@/lib/db";
import { probeAudio } from "@/lib/audio/probe";

export const runtime = "nodejs";

const ACCEPTED_EXTENSIONS = new Set([
  ".mp3", ".wav", ".m4a", ".mp4", ".aac", ".ogg", ".oga", ".opus", ".flac", ".webm", ".amr",
]);

export async function GET() {
  const jobs = getDb()
    .prepare(
      `SELECT j.*, (SELECT COUNT(*) FROM runs r WHERE r.job_id = j.id) AS run_count
       FROM jobs j ORDER BY j.created_at DESC`
    )
    .all();
  return NextResponse.json(jobs);
}

export async function POST(request: Request) {
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file in upload" }, { status: 400 });
  }

  const ext = path.extname(file.name).toLowerCase();
  const looksLikeAudio =
    file.type.startsWith("audio/") || file.type.startsWith("video/") || ACCEPTED_EXTENSIONS.has(ext);
  if (!looksLikeAudio) {
    return NextResponse.json(
      { error: `"${file.name}" does not look like an audio file` },
      { status: 400 }
    );
  }

  const id = crypto.randomUUID();
  const safeName = file.name.replace(/[^\w.\-က-႟]+/g, "_");
  const destPath = path.join(UPLOADS_DIR, `${id}-${safeName}`);
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.writeFileSync(destPath, Buffer.from(await file.arrayBuffer()));

  const probe = await probeAudio(destPath);

  getDb()
    .prepare(
      `INSERT INTO jobs (id, filename, path, mime, bytes, duration_sec, status)
       VALUES (?, ?, ?, ?, ?, ?, 'ready')`
    )
    .run(id, file.name, destPath, file.type || "audio/mpeg", file.size, probe.durationSec);

  const job = getDb().prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow;
  return NextResponse.json(job, { status: 201 });
}
