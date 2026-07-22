/**
 * Rough cost estimates, shown before you spend anything.
 *
 * The rate is a constant rather than a live lookup — Google doesn't expose
 * pricing as an API, and a hardcoded number that silently goes stale is worse
 * than one you can see and correct. Override it with
 * NEXT_PUBLIC_GOOGLE_STT_USD_PER_MINUTE if your account is on volume pricing
 * (tiers reportedly go as low as $0.004/min) or if the published rate changes.
 *
 * Current published rate: ~$0.016/min for standard v2 recognition.
 * https://cloud.google.com/speech-to-text/pricing
 *
 * Deliberately ignored, because they'd make the estimate less honest rather
 * than more accurate:
 *   - The monthly free tier, which would make an estimate read $0.00 right up
 *     until it doesn't.
 *   - Per-request rounding. v2 rounds to roughly the second, so splitting a
 *     file into chunks costs the same as sending it whole; this would matter
 *     if the increment were 15s, as it is for the on-prem product.
 */

const DEFAULT_USD_PER_MINUTE = 0.016;

export const USD_PER_MINUTE =
  Number(process.env.NEXT_PUBLIC_GOOGLE_STT_USD_PER_MINUTE) || DEFAULT_USD_PER_MINUTE;

/** Transcription cost for a clip, or null when duration is unknown. */
export function estimateTranscriptionUsd(durationSec: number | null | undefined): number | null {
  if (!durationSec || durationSec <= 0 || !Number.isFinite(durationSec)) return null;
  return (durationSec / 60) * USD_PER_MINUTE;
}

/**
 * Money, at a precision that doesn't overstate confidence. Sub-cent amounts
 * collapse to "<$0.01" rather than showing $0.003 — the rate itself isn't
 * that precise.
 */
export function formatUsd(usd: number | null): string {
  if (usd === null) return "—";
  if (usd < 0.01) return "<$0.01";
  if (usd < 1) return `$${usd.toFixed(2)}`;
  return `$${usd.toFixed(2)}`;
}

/** "~$0.03" for inline display, or null when there's nothing to show. */
export function formatEstimate(durationSec: number | null | undefined): string | null {
  const usd = estimateTranscriptionUsd(durationSec);
  return usd === null ? null : `~${formatUsd(usd)}`;
}
