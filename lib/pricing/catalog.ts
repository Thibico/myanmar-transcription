import { getAccessToken, googleConfig } from "../providers/google";

/**
 * Google Cloud Billing Catalog API — the only programmatic source of Google's
 * published prices.
 *
 * Every rule below is here because the live catalog broke a naive version of
 * this code:
 *
 *   - Speech-to-Text lives under the service **"Cloud Speech API"**. A regex
 *     for "speech api" matches "Cloud Text-to-Speech API" first, which is a
 *     different product; TTS is excluded explicitly.
 *   - The service list is ~1800 entries, so a small pageSize silently drops
 *     the one we want.
 *   - The service mixes in Automotive AI Agent and On-Device SKUs billed per
 *     car and per month, so non-time units are rejected rather than guessed at.
 *   - Some SKUs encode the monthly free allowance as tier 0 at $0.00. Taking
 *     the first tier reads free forever; the first *non-zero* tier is the rate
 *     that actually applies once the allowance is gone.
 *
 * Even with all that, picking "the" SKU is a judgement call — Recognition,
 * Recognition (Logged) and Dynamic Batch Recognition are all legitimate
 * answers depending on the account. Hence: every candidate is returned, the
 * UI shows which one a rate came from, and a manual override always wins.
 */

const BILLING_API = "https://cloudbilling.googleapis.com/v1";

export interface SkuRate {
  skuId: string;
  description: string;
  /** USD per minute, from the first tier that actually charges. */
  usdPerMinute: number;
  usageUnit: string;
}

export interface CatalogResult {
  rates: SkuRate[];
  /** Best guess for standard recognition, or null when nothing matched. */
  best: SkuRate | null;
  serviceId: string;
  serviceName: string;
}

interface BillingSku {
  skuId?: string;
  description?: string;
  pricingInfo?: Array<{
    pricingExpression?: {
      usageUnit?: string;
      tieredRates?: Array<{
        startUsageAmount?: number;
        unitPrice?: { currencyCode?: string; units?: string; nanos?: number };
      }>;
    };
  }>;
}

async function authedGet(url: string, token: string): Promise<unknown> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let detail = `HTTP ${res.status}`;
    try {
      const message = (JSON.parse(body) as { error?: { message?: string } }).error?.message;
      if (message) detail = message;
    } catch {
      /* keep the status */
    }
    const err = new Error(detail) as Error & { status: number };
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/** Google returns money as units + nanos; combine into a plain number. */
function toUsd(price: { units?: string; nanos?: number } | undefined): number {
  if (!price) return 0;
  return Number(price.units ?? 0) + Number(price.nanos ?? 0) / 1e9;
}

/**
 * Convert a unit price to USD-per-minute. Only time units are accepted —
 * "count" and "mo" belong to per-device and per-car SKUs that share this
 * service and must not be presented as an audio rate.
 */
const UNIT_TO_MINUTES: Record<string, number> = {
  min: 1,
  s: 60,
  ms: 60_000,
  h: 1 / 60,
};

function perMinute(price: number, usageUnit: string): number | null {
  const factor = UNIT_TO_MINUTES[usageUnit.trim().toLowerCase()];
  return factor === undefined ? null : price * factor;
}

/** The first tier that actually charges — tier 0 is often the free allowance. */
function firstChargedRate(
  tiers: Array<{ unitPrice?: { units?: string; nanos?: number } }> | undefined
): number | null {
  for (const tier of tiers ?? []) {
    const usd = toUsd(tier.unitPrice);
    if (usd > 0) return usd;
  }
  return null;
}

export async function fetchSpeechRates(): Promise<CatalogResult> {
  const { saJson } = googleConfig();
  if (!saJson) throw new Error("Google credentials are not configured");
  const token = await getAccessToken(saJson);

  // 1. Find the service. Page through — the catalog has ~1800 entries.
  const services: Array<{ serviceId?: string; displayName?: string }> = [];
  let servicePage = "";
  for (let page = 0; page < 10; page++) {
    const body = (await authedGet(
      `${BILLING_API}/services?pageSize=5000${servicePage ? `&pageToken=${encodeURIComponent(servicePage)}` : ""}`,
      token
    )) as { services?: typeof services; nextPageToken?: string };
    services.push(...(body.services ?? []));
    servicePage = body.nextPageToken ?? "";
    if (!servicePage) break;
  }

  const service = services.find((s) => {
    const name = s.displayName ?? "";
    if (/text.to.speech/i.test(name)) return false; // different product
    if (/on.?prem|internal/i.test(name)) return false; // not the hosted API
    return /cloud speech api|speech.to.text/i.test(name);
  });
  if (!service?.serviceId) {
    throw new Error(
      `Could not find the Speech-to-Text service in the billing catalog (searched ${services.length} services)`
    );
  }

  // 2. Page through its SKUs.
  const skus: BillingSku[] = [];
  let skuPage = "";
  for (let page = 0; page < 10; page++) {
    const body = (await authedGet(
      `${BILLING_API}/services/${service.serviceId}/skus?pageSize=5000${skuPage ? `&pageToken=${encodeURIComponent(skuPage)}` : ""}`,
      token
    )) as { skus?: BillingSku[]; nextPageToken?: string };
    skus.push(...(body.skus ?? []));
    skuPage = body.nextPageToken ?? "";
    if (!skuPage) break;
  }

  // 3. Keep only time-billed speech-recognition SKUs.
  const rates: SkuRate[] = [];
  for (const sku of skus) {
    const description = sku.description ?? "";
    if (!/speech.to.text/i.test(description)) continue;
    if (/on.?device|subscription|model training|endpoint/i.test(description)) continue;

    const expr = sku.pricingInfo?.[0]?.pricingExpression;
    const unit = expr?.usageUnit ?? "";
    const charged = firstChargedRate(expr?.tieredRates);
    if (charged === null || !unit) continue;

    const rate = perMinute(charged, unit);
    if (rate === null || rate <= 0) continue;

    rates.push({
      skuId: sku.skuId ?? "",
      description,
      usdPerMinute: rate,
      usageUnit: unit,
    });
  }

  // 4. Best guess: plain "Recognition". Logged pricing requires opting into
  //    data logging, and Dynamic Batch is a different call path — both are
  //    cheaper, so defaulting to either would understate the bill.
  const score = (r: SkuRate): number => {
    const d = r.description.toLowerCase();
    let s = 0;
    if (/\brecognition\b/.test(d)) s += 3;
    if (/logged/.test(d)) s -= 3;
    if (/dynamic batch/.test(d)) s -= 2;
    if (/medical|premium|custom model/.test(d)) s -= 2;
    return s;
  };
  const best =
    rates.length === 0
      ? null
      : [...rates].sort((a, b) => score(b) - score(a) || b.usdPerMinute - a.usdPerMinute)[0];

  return {
    rates: rates.sort((a, b) => a.usdPerMinute - b.usdPerMinute),
    best,
    serviceId: service.serviceId,
    serviceName: service.displayName ?? "",
  };
}
