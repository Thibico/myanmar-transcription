"use client";

import { useCallback, useEffect, useState } from "react";
import type { EffectiveRate } from "@/lib/pricing/format";

type Values = Record<string, string>;

interface SkuCandidate {
  skuId: string;
  description: string;
  usdPerMinute: number;
}

type PricingResponse = EffectiveRate & { candidates?: SkuCandidate[] };

const GOOGLE_FIELDS = [
  {
    key: "google_project_id",
    label: "Project ID",
    placeholder: "myanmar-transcription-123456",
    hint: "The project ID from the GCP console — not the display name.",
  },
  {
    key: "google_region",
    label: "Region",
    placeholder: "asia-southeast1",
    hint: "Chirp 2 and Burmese only overlap in asia-southeast1 and europe-west4. us-central1 will not work.",
  },
  {
    key: "google_model",
    label: "Model",
    placeholder: "chirp_2",
    hint: "chirp_2 is the model with documented my-MM support.",
  },
] as const;

export default function SettingsPage() {
  const [values, setValues] = useState<Values>({});
  const [savedCard, setSavedCard] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [rate, setRate] = useState<PricingResponse | null>(null);
  const [candidates, setCandidates] = useState<SkuCandidate[]>([]);
  const [pricingError, setPricingError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then((s: Values) => {
        const next: Values = {};
        for (const [k, v] of Object.entries(s)) next[k] = v ?? "";
        setValues(next);
      });
  }, []);

  const loadPricing = useCallback(() => {
    fetch("/api/pricing")
      .then((r) => (r.ok ? r.json() : null))
      .then((body: PricingResponse | null) => {
        if (!body) return;
        setRate(body);
        setCandidates(body.candidates ?? []);
      })
      .catch(() => {
        /* estimates are advisory — leave the panel showing what it had */
      });
  }, []);

  useEffect(loadPricing, [loadPricing]);

  /**
   * Explicit fetch, so unlike the passive load this one surfaces the failure.
   * "Billing API not enabled" is the expected first answer and the user needs
   * to see it to act on it.
   */
  const refreshPricing = async () => {
    setBusy("pricing-refresh");
    setPricingError(null);
    try {
      const res = await fetch("/api/pricing", { method: "POST" });
      const body = await res.json();
      if (!res.ok || body.ok === false) {
        setPricingError(body.error ?? "Could not reach the billing catalog");
      } else {
        setRate(body);
        setCandidates(body.candidates ?? []);
      }
    } catch (err) {
      setPricingError(err instanceof Error ? err.message : "Network error");
    } finally {
      setBusy(null);
    }
  };

  const set = (key: string, value: string) => {
    setValues((v) => ({ ...v, [key]: value }));
    setSavedCard(null);
  };

  const save = async (card: string, keys: string[]) => {
    setBusy(card);
    setSavedCard(null);
    setResults((r) => ({ ...r, [card]: "" }));
    try {
      const body: Values = {};
      for (const k of keys) body[k] = values[k] ?? "";
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const s = (await res.json()) as Values;
      setValues((v) => {
        const next = { ...v };
        for (const k of keys) next[k] = s[k] ?? "";
        return next;
      });
      setSavedCard(card);
    } finally {
      setBusy(null);
    }
  };

  const test = async (card: string, provider: string) => {
    setBusy(card);
    setResults((r) => ({ ...r, [card]: "" }));
    try {
      const res = await fetch("/api/settings/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const body = await res.json();
      setResults((r) => ({
        ...r,
        [card]: body.ok ? "✓ Connection OK" : `✗ ${body.error}`,
      }));
    } finally {
      setBusy(null);
    }
  };

  const actions = (card: string, provider: string, keys: string[]) => {
    const result = results[card];
    return (
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          onClick={() => save(card, keys)}
          disabled={busy !== null}
          className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900"
        >
          Save
        </button>
        <button
          onClick={() => test(card, provider)}
          disabled={busy !== null}
          className="rounded-lg border border-neutral-300 px-4 py-2 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
        >
          Test connection
        </button>
        {savedCard === card && <span className="text-sm text-green-600">Saved</span>}
        {result && (
          <span
            className={`text-sm ${result.startsWith("✓") ? "text-green-600" : "text-red-600"}`}
          >
            {result}
          </span>
        )}
      </div>
    );
  };

  const inputClass =
    "mt-1 w-full rounded-lg border border-neutral-300 bg-transparent px-3 py-2 text-sm dark:border-neutral-700";

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-xl font-semibold">Settings</h1>

      <section className="rounded-xl border border-neutral-200 p-5 dark:border-neutral-800">
        <h2 className="font-medium">Google Speech-to-Text</h2>
        <p className="mt-1 text-sm text-neutral-500">
          Chirp 2 with <code className="text-xs">my-MM</code> — the only provider here that
          returns native Myanmar script. See <code className="text-xs">GCP-SETUP.local.md</code>{" "}
          in the repo for how to create the service account.
        </p>

        <label className="mt-4 block text-sm">
          <span className="text-neutral-700 dark:text-neutral-300">Service account JSON</span>
          <textarea
            value={values.google_sa_json ?? ""}
            onChange={(e) => set("google_sa_json", e.target.value)}
            rows={5}
            placeholder='{"type": "service_account", "project_id": …}'
            className={`${inputClass} font-mono text-xs`}
          />
        </label>

        {GOOGLE_FIELDS.map((f) => (
          <label key={f.key} className="mt-3 block text-sm">
            <span className="text-neutral-700 dark:text-neutral-300">{f.label}</span>
            <input
              type="text"
              value={values[f.key] ?? ""}
              onChange={(e) => set(f.key, e.target.value)}
              placeholder={f.placeholder}
              className={inputClass}
            />
            <span className="mt-1 block text-xs text-neutral-500">{f.hint}</span>
          </label>
        ))}

        {actions("google", "google", [
          "google_sa_json",
          "google_project_id",
          "google_region",
          "google_model",
        ])}
      </section>

      <section className="rounded-xl border border-neutral-200 p-5 dark:border-neutral-800">
        <h2 className="font-medium">Anthropic</h2>
        <p className="mt-1 text-sm text-neutral-500">
          Optional. Powers the Clean up and Translate passes on a finished transcript. Get a key
          at console.anthropic.com.
        </p>
        <input
          type="password"
          value={values.anthropic_api_key ?? ""}
          onChange={(e) => set("anthropic_api_key", e.target.value)}
          placeholder="sk-ant-…"
          className={`${inputClass} mt-3`}
        />
        {actions("anthropic", "anthropic", ["anthropic_api_key"])}
      </section>

      <section className="rounded-xl border border-neutral-200 p-5 dark:border-neutral-800">
        <h2 className="font-medium">Cost estimates</h2>
        <p className="mt-1 text-sm text-neutral-500">
          Display only — nothing here changes what Google actually bills. The app can read
          Google&apos;s published prices from the Cloud Billing Catalog API, but Speech-to-Text
          publishes many SKUs and auto-matching can pick the wrong one, so you can pin either the
          SKU or the rate itself.
        </p>

        <p className="mt-3 rounded-lg bg-neutral-50 px-3 py-2 text-sm dark:bg-neutral-900">
          Currently using <strong>${rate?.usdPerMinute.toFixed(4) ?? "—"}/min</strong>
          {rate && (
            <span className="text-neutral-500">
              {" — "}
              {rate.source === "override"
                ? "your manual override"
                : rate.source === "catalog"
                  ? `from the billing catalog${rate.sku ? `: ${rate.sku}` : ""}`
                  : "published standard rate (no live fetch yet)"}
            </span>
          )}
        </p>

        {pricingError && (
          <p className="mt-2 text-sm text-red-600">
            {pricingError}
            {/^Cloud Billing API has not been used/.test(pricingError) && (
              <>
                {" "}
                Enable it at{" "}
                <code className="text-xs">console.cloud.google.com/apis/library/cloudbilling.googleapis.com</code>
                .
              </>
            )}
          </p>
        )}

        <label className="mt-4 block text-sm">
          <span className="text-neutral-700 dark:text-neutral-300">Rate override (USD/min)</span>
          <input
            type="text"
            inputMode="decimal"
            value={values.google_usd_per_minute ?? ""}
            onChange={(e) => set("google_usd_per_minute", e.target.value)}
            placeholder="leave blank to use the catalog or default"
            className={inputClass}
          />
          <span className="mt-1 block text-xs text-neutral-500">
            Wins over everything else. Use it if you&apos;re on volume pricing (tiers reportedly
            reach $0.004/min) or the catalog matched the wrong SKU.
          </span>
        </label>

        {candidates.length > 0 && (
          <label className="mt-3 block text-sm">
            <span className="text-neutral-700 dark:text-neutral-300">
              Pin a SKU ({candidates.length} found)
            </span>
            <select
              value={values.google_price_sku_id ?? ""}
              onChange={(e) => set("google_price_sku_id", e.target.value)}
              className={inputClass}
            >
              <option value="">Auto — best guess</option>
              {candidates.map((c) => (
                <option key={c.skuId} value={c.skuId}>
                  ${c.usdPerMinute.toFixed(4)}/min — {c.description}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            onClick={() => save("pricing", ["google_usd_per_minute", "google_price_sku_id"])}
            disabled={busy !== null}
            className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900"
          >
            Save
          </button>
          <button
            onClick={refreshPricing}
            disabled={busy !== null}
            className="rounded-lg border border-neutral-300 px-4 py-2 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
          >
            {busy === "pricing-refresh" ? "Fetching…" : "Fetch latest prices"}
          </button>
          {savedCard === "pricing" && <span className="text-sm text-green-600">Saved</span>}
        </div>
      </section>

      <p className="text-xs text-neutral-500">
        Secrets are stored in plaintext in <code>./data/app.db</code> (gitignored). This app is
        designed to run locally for a single user — don&apos;t deploy it as-is. Each field also
        falls back to an environment variable when nothing is saved here.
      </p>
    </div>
  );
}
