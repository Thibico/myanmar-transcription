/**
 * Pure formatting helpers, safe to import from client components.
 *
 * Deliberately has no Node dependencies — the catalog client and the
 * resolution layer both reach for `fs` and the Google auth library, so
 * anything a "use client" file needs lives here instead.
 */

/**
 * Published standard rate for Speech-to-Text v2, used when no live catalog
 * rate has been fetched and no manual override is set.
 * https://cloud.google.com/speech-to-text/pricing
 */
export const DEFAULT_USD_PER_MINUTE = 0.016;

/** Where a displayed rate came from, so the UI can say so honestly. */
export type RateSource = "override" | "catalog" | "default";

export interface EffectiveRate {
  usdPerMinute: number;
  source: RateSource;
  /** SKU description, when the rate came from the billing catalog. */
  sku?: string | null;
  /** ISO timestamp of the catalog fetch, when applicable. */
  fetchedAt?: string | null;
}

export const FALLBACK_RATE: EffectiveRate = {
  usdPerMinute: DEFAULT_USD_PER_MINUTE,
  source: "default",
};

/** Transcription cost for a clip, or null when duration is unknown. */
export function estimateTranscriptionUsd(
  durationSec: number | null | undefined,
  usdPerMinute: number
): number | null {
  if (!durationSec || durationSec <= 0 || !Number.isFinite(durationSec)) return null;
  return (durationSec / 60) * usdPerMinute;
}

/**
 * Money at a precision that doesn't overstate confidence — sub-cent amounts
 * collapse to "<$0.01" rather than showing $0.003.
 */
export function formatUsd(usd: number | null): string {
  if (usd === null) return "—";
  if (usd < 0.01) return "<$0.01";
  return `$${usd.toFixed(2)}`;
}

/** "~$0.03" for inline display, or null when there's nothing to show. */
export function formatEstimate(
  durationSec: number | null | undefined,
  usdPerMinute: number
): string | null {
  const usd = estimateTranscriptionUsd(durationSec, usdPerMinute);
  return usd === null ? null : `~${formatUsd(usd)}`;
}

/** Human explanation of where the rate came from, for tooltips. */
export function describeRate(rate: EffectiveRate): string {
  const per = `$${rate.usdPerMinute.toFixed(4)}/min`;
  switch (rate.source) {
    case "override":
      return `${per} — rate you set manually in Settings.`;
    case "catalog":
      return `${per} — from Google's billing catalog${
        rate.sku ? ` (${rate.sku})` : ""
      }${rate.fetchedAt ? `, fetched ${rate.fetchedAt.slice(0, 10)}` : ""}.`;
    default:
      return `${per} — published standard rate. Not fetched live; set an override in Settings if your account differs.`;
  }
}
