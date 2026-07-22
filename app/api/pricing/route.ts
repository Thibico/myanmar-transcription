import { NextResponse } from "next/server";
import { cachedCandidates, getEffectiveRate, refreshCatalog } from "@/lib/pricing/resolve";

export const runtime = "nodejs";

/**
 * GET — the rate to display, plus where it came from. Never fails: cost
 * estimates are advisory, and a broken price lookup must not break the pages
 * that show them.
 */
export async function GET() {
  const rate = await getEffectiveRate();
  return NextResponse.json({ ...rate, candidates: cachedCandidates() });
}

/**
 * POST — force a catalog refresh. Unlike GET this reports failures, because
 * the user explicitly asked for a fetch and needs to know why it didn't work
 * (Billing API disabled is the usual answer).
 */
export async function POST() {
  try {
    await refreshCatalog();
    const rate = await getEffectiveRate(false);
    return NextResponse.json({ ok: true, ...rate, candidates: cachedCandidates() });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not reach the billing catalog";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}
