"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { describeRate, formatEstimate } from "@/lib/pricing/format";
import { useRate } from "@/lib/pricing/use-rate";

interface JobListItem {
  id: string;
  filename: string;
  bytes: number;
  duration_sec: number | null;
  created_at: string;
  status: string;
  run_count: number;
}

interface ProviderInfo {
  id: string;
  label: string;
  model: string;
  configured: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function formatDuration(sec: number | null): string {
  if (sec == null) return "—";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function HomePage() {
  const rate = useRate();
  const [jobs, setJobs] = useState<JobListItem[]>([]);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const [jobsRes, providersRes] = await Promise.all([
      fetch("/api/jobs"),
      fetch("/api/providers"),
    ]);
    setJobs(await jobsRes.json());
    setProviders(await providersRes.json());
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const upload = useCallback(
    async (file: File) => {
      setUploading(true);
      setError(null);
      try {
        const form = new FormData();
        form.append("file", file);
        const res = await fetch("/api/jobs", { method: "POST", body: form });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error ?? `Upload failed (${res.status})`);
        }
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setUploading(false);
      }
    },
    [refresh]
  );

  const unconfigured = providers.filter((p) => !p.configured);

  return (
    <div className="space-y-8">
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const file = e.dataTransfer.files[0];
          if (file) upload(file);
        }}
        onClick={() => fileInput.current?.click()}
        className={`cursor-pointer rounded-xl border-2 border-dashed p-10 text-center transition-colors ${
          dragOver
            ? "border-blue-500 bg-blue-50 dark:bg-blue-950/30"
            : "border-neutral-300 hover:border-neutral-400 dark:border-neutral-700"
        }`}
      >
        <input
          ref={fileInput}
          type="file"
          accept="audio/*,video/mp4,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.webm,.amr"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) upload(file);
            e.target.value = "";
          }}
        />
        <p className="text-lg font-medium">
          {uploading ? "Uploading…" : "Drop a Burmese audio file here"}
        </p>
        <p className="mt-1 text-sm text-neutral-500">
          or click to browse — mp3, wav, m4a, ogg, flac…
        </p>
      </section>

      {error && (
        <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </p>
      )}

      {unconfigured.length > 0 && (
        <p className="text-sm text-neutral-500">
          {unconfigured.map((p) => p.label).join(", ")} not configured yet —{" "}
          <Link href="/settings" className="underline">
            add API keys in Settings
          </Link>
          .
        </p>
      )}

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-neutral-500">
          Jobs
        </h2>
        {jobs.length === 0 ? (
          <p className="text-sm text-neutral-500">No uploads yet.</p>
        ) : (
          <ul className="divide-y divide-neutral-200 rounded-xl border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
            {jobs.map((job) => (
              <li key={job.id}>
                <Link
                  href={`/jobs/${job.id}`}
                  className="flex items-center gap-4 px-4 py-3 hover:bg-neutral-50 dark:hover:bg-neutral-900"
                >
                  <span className="min-w-0 flex-1 truncate font-medium">{job.filename}</span>
                  <span className="text-xs text-neutral-500">
                    {formatDuration(job.duration_sec)} · {formatBytes(job.bytes)}
                    {formatEstimate(job.duration_sec, rate.usdPerMinute) && (
                      <>
                        {" · "}
                        <span title={describeRate(rate)}>
                          {formatEstimate(job.duration_sec, rate.usdPerMinute)}
                        </span>
                      </>
                    )}
                  </span>
                  <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                    {job.run_count} run{job.run_count === 1 ? "" : "s"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
