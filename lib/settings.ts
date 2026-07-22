import { getDb } from "./db";

/**
 * Settings live in the SQLite `settings` table (plaintext — this is a
 * single-user local app; see README). Environment variables act as a
 * fallback so an existing key in `.env.local` is picked up automatically.
 */
export const SETTING_KEYS = {
  /** Full service-account JSON, pasted from the GCP console. */
  google_sa_json: { env: "GOOGLE_SA_JSON", secret: true },
  google_project_id: { env: "GOOGLE_PROJECT_ID", secret: false },
  /** Chirp 2 is region-bound; the app calls a regional endpoint, not the global one. */
  google_region: { env: "GOOGLE_REGION", secret: false },
  google_model: { env: "GOOGLE_MODEL", secret: false },
  /** Post-processing (Burmese cleanup + English translation). */
  anthropic_api_key: { env: "ANTHROPIC_API_KEY", secret: true },
  /**
   * Cost-estimate rate overrides. Display only — these never affect what
   * Google actually bills. The manual rate wins over the billing catalog,
   * because auto-matching a SKU can pick the wrong one and volume tiers
   * depend on monthly usage the app cannot see.
   */
  google_usd_per_minute: { env: "GOOGLE_USD_PER_MINUTE", secret: false },
  google_price_sku_id: { env: "GOOGLE_PRICE_SKU_ID", secret: false },
} as const;

/**
 * Region is not a free choice: Chirp 2 ships in us-central1 / europe-west4 /
 * asia-southeast1, but Burmese (my-MM) is only offered in asia-southeast1 /
 * europe-west4 / eu. Only those two overlap, so us-central1 — the usual default
 * in Google's own examples — fails for this app. asia-southeast1 is also the
 * closest region to Myanmar.
 */
export const SETTING_DEFAULTS: Partial<Record<keyof typeof SETTING_KEYS, string>> = {
  google_region: "asia-southeast1",
  google_model: "chirp_2",
};

export type SettingKey = keyof typeof SETTING_KEYS;

export const MASK = "••••••••";

export function getSetting(key: SettingKey): string | null {
  const row = getDb()
    .prepare("SELECT value FROM settings WHERE key = ?")
    .get(key) as { value: string } | undefined;
  if (row?.value) return row.value;
  const env = SETTING_KEYS[key].env;
  return (env && process.env[env]) || SETTING_DEFAULTS[key] || null;
}

export function setSetting(key: SettingKey, value: string): void {
  getDb()
    .prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    )
    .run(key, value);
}

/** Masked view for GET /api/settings — never returns secret values. */
export function maskedSettings(): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const key of Object.keys(SETTING_KEYS) as SettingKey[]) {
    const value = getSetting(key);
    out[key] = value ? (SETTING_KEYS[key].secret ? MASK : value) : null;
  }
  return out;
}

/**
 * Apply a PUT body: only writes keys whose submitted value is non-empty and
 * not the mask placeholder, so an untouched masked field never clobbers a
 * stored secret.
 */
export function applySettings(body: Record<string, unknown>): void {
  for (const key of Object.keys(SETTING_KEYS) as SettingKey[]) {
    const value = body[key];
    if (typeof value === "string" && value.length > 0 && value !== MASK) {
      setSetting(key, value.trim());
    }
  }
}
