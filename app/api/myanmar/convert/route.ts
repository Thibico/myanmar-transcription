import { NextResponse } from "next/server";
import { convertMyanmar } from "@/lib/myanmar";

export const runtime = "nodejs";

/** POST { text, direction: "zg2uni" | "uni2zg" } — manual encoding toggle. */
export async function POST(request: Request) {
  const { text, direction } = (await request.json()) as {
    text?: unknown;
    direction?: unknown;
  };
  if (typeof text !== "string" || (direction !== "zg2uni" && direction !== "uni2zg")) {
    return NextResponse.json(
      { error: "Expected { text: string, direction: 'zg2uni' | 'uni2zg' }" },
      { status: 400 }
    );
  }
  return NextResponse.json({ text: convertMyanmar(text, direction) });
}
