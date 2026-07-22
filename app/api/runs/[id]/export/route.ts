import { getDb, type RunRow, type SegmentRow } from "@/lib/db";
import { EXPORTERS, type ExportFormat } from "@/lib/export";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const { id } = await params;
  const db = getDb();
  const run = db.prepare("SELECT * FROM runs WHERE id = ?").get(id) as RunRow | undefined;
  if (!run) return new Response("Run not found", { status: 404 });

  const format = new URL(request.url).searchParams.get("format") as ExportFormat | null;
  const exporter = format && EXPORTERS[format];
  if (!exporter) {
    return new Response(`format must be one of: ${Object.keys(EXPORTERS).join(", ")}`, {
      status: 400,
    });
  }

  const segments = db
    .prepare("SELECT * FROM segments WHERE run_id = ? ORDER BY idx ASC")
    .all(id) as SegmentRow[];
  const job = db.prepare("SELECT filename FROM jobs WHERE id = ?").get(run.job_id) as {
    filename: string;
  };
  const base = job.filename.replace(/\.[^.]+$/, "") || "transcript";
  const filename = `${base}.${run.provider}.${exporter.extension}`;

  return new Response(exporter.render(segments), {
    headers: {
      "Content-Type": exporter.mime,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    },
  });
}
