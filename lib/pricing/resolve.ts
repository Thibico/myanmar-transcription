import { getDb } from "../db";
import { getSetting } from "../settings";
import { fetchSpeechRates, type SkuRate } from "./catalog";
import { DEFAULT_USD_PER_MINUTE, FALLBACK_RATE, type EffectiveRate } from "./format";

/**
 * Resolves the rate used for cost estimates, in strict precedence:
 *
 *   1. A manual override in Settings — always wins. It exists precisely
 *      because catalog auto-matching can pick the wrong SKU, and because
 *      volume-tier pricing depends on monthly usage the app can't see.
 *   2. A cached catalog fetch, refreshed at most daily.
 *   3. The published standard rate.
 *
 * Estimates are advisory, so every failure degrades quietly to the next tier
 * rather than surfacing an error — a broken price lookup should never block
 * transcription.
 */

const CACHE_KEY = "pricing_cache";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface PricingCache {
  usdPerMinute: number;
  sku: string | null;
  skuId: string | null;
  fetchedAt: string;
  candidates: SkuRate[];
}

function readCache(): PricingCache | null {
  const row = getDb()
    .prepare("SELECT value FROM settings WHERE key = ?")
    .get(CACHE_KEY) as { value: string } | undefined;
  if (!row?.value) return null;
  try {
    return JSON.parse(row.value) as PricingCache;
  } catch {
    return null;
  }
}

function writeCache(cache: PricingCache): void {
  getDb()
    .prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    )
    .run(CACHE_KEY, JSON.stringify(cache));
}

function isStale(cache: PricingCache | null): boolean {
  if (!cache) return true;
  const age = Date.now() - new Date(cache.fetchedAt).getTime();
  return !Number.isFinite(age) || age > MAX_AGE_MS;
}

/** Manual override, if the user pinned one. */
function overrideRate(): number | null {
  const raw = getSetting("google_usd_per_minute");
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Fetch from the billing catalog and cache the result. Chooses the SKU the
 * user pinned by id when there is one, otherwise the catalog's best guess.
 */
export async function refreshCatalog(): Promise<PricingCache> {
  const { rates, best } = await fetchSpeechRates();
  const pinnedId = getSetting("google_price_sku_id");
  const chosen = (pinnedId && rates.find((r) => r.skuId === pinnedId)) || best;

  const cache: PricingCache = {
    usdPerMinute: chosen?.usdPerMinute ?? DEFAULT_USD_PER_MINUTE,
    sku: chosen?.description ?? null,
    skuId: chosen?.skuId ?? null,
    fetchedAt: new Date().toISOString(),
    candidates: rates,
  };
  writeCache(cache);
  return cache;
}

/**
 * The rate to display. Never throws — estimates are advisory and must not
 * break the pages that show them.
 */
export async function getEffectiveRate(allowFetch = true): Promise<EffectiveRate> {
  const manual = overrideRate();
  if (manual !== null) return { usdPerMinute: manual, source: "override" };

  let cache = readCache();
  if (allowFetch && isStale(cache)) {
    try {
      cache = await refreshCatalog();
    } catch {
      // Billing API disabled, no permission, or offline — fall through to
      // whatever we already had, then to the published default.
    }
  }

  if (cache?.usdPerMinute) {
    return {
      usdPerMinute: cache.usdPerMinute,
      source: "catalog",
      sku: cache.sku,
      fetchedAt: cache.fetchedAt,
    };
  }
  return FALLBACK_RATE;
}

/** Cached SKU candidates, for the picker in Settings. */
export function cachedCandidates(): SkuRate[] {
  return readCache()?.candidates ?? [];
}
