import { getDb } from "./db";

/**
 * Settings live in the SQLite `settings` table (plaintext — this is a
 * single-user local app; see README). Environment variables act as a
 * fallback so an existing key in `.env.local` is picked up automatically.
 */
export const SETTING_KEYS = {
  groq_api_key: { env: "GROQ_API_KEY", secret: true },
  // Future providers (PR 2+): openai_api_key, google_sa_json, anthropic_api_key…
} as const;

export type SettingKey = keyof typeof SETTING_KEYS;

export const MASK = "••••••••";

export function getSetting(key: SettingKey): string | null {
  const row = getDb()
    .prepare("SELECT value FROM settings WHERE key = ?")
    .get(key) as { value: string } | undefined;
  if (row?.value) return row.value;
  const env = SETTING_KEYS[key].env;
  return (env && process.env[env]) || null;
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
