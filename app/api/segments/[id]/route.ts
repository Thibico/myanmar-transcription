import { NextResponse } from "next/server";
import { getDb, type SegmentRow } from "@/lib/db";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** PATCH { edited_text } — save a manual correction for one segment. */
export async function PATCH(request: Request, { params }: Params) {
  const { id } = await params;
  const db = getDb();
  const segment = db.prepare("SELECT * FROM segments WHERE id = ?").get(id) as
    | SegmentRow
    | undefined;
  if (!segment) return NextResponse.json({ error: "Segment not found" }, { status: 404 });

  const body = (await request.json()) as { edited_text?: unknown };
  if (typeof body.edited_text !== "string") {
    return NextResponse.json({ error: "edited_text must be a string" }, { status: 400 });
  }

  // Storing an edit identical to the raw text (or empty) clears the override.
  const trimmed = body.edited_text.trim();
  const value = trimmed && trimmed !== segment.text.trim() ? body.edited_text : null;
  db.prepare("UPDATE segments SET edited_text = ? WHERE id = ?").run(value, id);

  const updated = db.prepare("SELECT * FROM segments WHERE id = ?").get(id);
  return NextResponse.json(updated);
}
