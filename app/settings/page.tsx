"use client";

import { useEffect, useState } from "react";

export default function SettingsPage() {
  const [groqKey, setGroqKey] = useState("");
  const [saved, setSaved] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then((s) => setGroqKey(s.groq_api_key ?? ""));
  }, []);

  const save = async () => {
    setBusy(true);
    setSaved(false);
    setTestResult(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groq_api_key: groqKey }),
      });
      const s = await res.json();
      setGroqKey(s.groq_api_key ?? "");
      setSaved(true);
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/settings/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "groq" }),
      });
      const body = await res.json();
      setTestResult(body.ok ? "✓ Connection OK" : `✗ ${body.error}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-xl space-y-6">
      <h1 className="text-xl font-semibold">Settings</h1>

      <section className="rounded-xl border border-neutral-200 p-5 dark:border-neutral-800">
        <h2 className="font-medium">Groq</h2>
        <p className="mt-1 text-sm text-neutral-500">
          Whisper large-v3 transcription. Get a key at console.groq.com. A{" "}
          <code className="text-xs">GROQ_API_KEY</code> in <code className="text-xs">.env.local</code>{" "}
          is used automatically when no key is saved here.
        </p>
        <input
          type="password"
          value={groqKey}
          onChange={(e) => {
            setGroqKey(e.target.value);
            setSaved(false);
          }}
          placeholder="gsk_…"
          className="mt-3 w-full rounded-lg border border-neutral-300 bg-transparent px-3 py-2 text-sm dark:border-neutral-700"
        />
        <div className="mt-3 flex items-center gap-3">
          <button
            onClick={save}
            disabled={busy}
            className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900"
          >
            Save
          </button>
          <button
            onClick={test}
            disabled={busy}
            className="rounded-lg border border-neutral-300 px-4 py-2 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
          >
            Test connection
          </button>
          {saved && <span className="text-sm text-green-600">Saved</span>}
          {testResult && (
            <span
              className={`text-sm ${
                testResult.startsWith("✓") ? "text-green-600" : "text-red-600"
              }`}
            >
              {testResult}
            </span>
          )}
        </div>
      </section>

      <p className="text-xs text-neutral-500">
        Keys are stored in plaintext in <code>./data/app.db</code> (gitignored). This app is
        designed to run locally for a single user — don&apos;t deploy it as-is.
      </p>
    </div>
  );
}
