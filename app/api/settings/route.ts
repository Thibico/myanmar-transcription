import { NextResponse } from "next/server";
import { applySettings, maskedSettings } from "@/lib/settings";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(maskedSettings());
}

export async function PUT(request: Request) {
  const body = (await request.json()) as Record<string, unknown>;
  applySettings(body);
  return NextResponse.json(maskedSettings());
}
