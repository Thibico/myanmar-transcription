import fs from "node:fs";
import { getDb, type JobRow } from "@/lib/db";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** Streams the uploaded audio with Range support so the player can seek. */
export async function GET(request: Request, { params }: Params) {
  const { id } = await params;
  const job = getDb().prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
  if (!job || !fs.existsSync(job.path)) {
    return new Response("Not found", { status: 404 });
  }

  const size = fs.statSync(job.path).size;
  const mime = job.mime || "audio/mpeg";
  const range = request.headers.get("range");

  let start = 0;
  let end = size - 1;
  let status = 200;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      if (match[1]) start = parseInt(match[1], 10);
      if (match[2]) end = Math.min(parseInt(match[2], 10), size - 1);
      else if (!match[1]) start = 0;
      if (start > end || start >= size) {
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${size}` },
        });
      }
      status = 206;
    }
  }

  const nodeStream = fs.createReadStream(job.path, { start, end });
  const body = new ReadableStream({
    start(controller) {
      nodeStream.on("data", (chunk: string | Buffer) =>
        controller.enqueue(typeof chunk === "string" ? new TextEncoder().encode(chunk) : new Uint8Array(chunk))
      );
      nodeStream.on("end", () => controller.close());
      nodeStream.on("error", (err) => controller.error(err));
    },
    cancel() {
      nodeStream.destroy();
    },
  });

  const headers: Record<string, string> = {
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Content-Length": String(end - start + 1),
  };
  if (status === 206) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;

  return new Response(body, { status, headers });
}
