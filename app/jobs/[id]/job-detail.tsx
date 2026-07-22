"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { describeRate, formatEstimate } from "@/lib/pricing/format";
import { useRate } from "@/lib/pricing/use-rate";

interface Job {
  id: string;
  filename: string;
  bytes: number;
  duration_sec: number | null;
  status: string;
}

interface Run {
  id: string;
  provider: string;
  model: string;
  status: "queued" | "chunking" | "running" | "done" | "error";
  error: string | null;
  progress: number;
  created_at: string;
}

interface Segment {
  id: string;
  run_id: string;
  idx: number;
  start_sec: number;
  end_sec: number;
  /** Verbatim layer: exactly what the recogniser returned. Never overwritten. */
  text: string;
  edited_text: string | null;
  /** Editorial layer, populated on demand by the Claude passes. */
  cleaned_text: string | null;
  translation: string | null;
}

interface ProviderInfo {
  id: string;
  label: string;
  model: string;
  configured: boolean;
}

const STATUS_STYLES: Record<Run["status"], string> = {
  queued: "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300",
  chunking: "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
  running: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
  done: "bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300",
  error: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
};

/**
 * Textarea that grows to fit its content instead of scrolling internally.
 *
 * Sizing has to happen on mount, not just on input: segments arrive already
 * populated, so a resize-on-type-only handler leaves every row stuck at one
 * line with the rest clipped. It also re-runs on window resize, because
 * changing the width rewraps the text and changes the required height.
 */
function AutoGrowTextarea({
  defaultValue,
  onCommit,
  className,
}: {
  defaultValue: string;
  onCommit: (value: string) => void;
  className?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  const resize = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    // Collapse first — scrollHeight only shrinks if the box isn't already tall.
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  // Layout effect so the row is correctly sized before the browser paints,
  // avoiding a visible one-line flash on load.
  useLayoutEffect(resize, [resize, defaultValue]);

  useEffect(() => {
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [resize]);

  return (
    <textarea
      ref={ref}
      defaultValue={defaultValue}
      rows={1}
      onInput={resize}
      onBlur={(e) => {
        if (e.target.value !== defaultValue) onCommit(e.target.value);
      }}
      className={className}
    />
  );
}

/**
 * Confirmation before a run, because clicking Transcribe spends money.
 *
 * Escape and backdrop-click both cancel; Confirm is focused on open so the
 * keyboard path is Enter to proceed, Escape to back out. The estimate is
 * repeated here rather than relying on the caller having read it elsewhere on
 * the page — this dialog is the last point before the charge.
 */
function ConfirmRunDialog({
  providerLabel,
  model,
  durationSec,
  estimate,
  rateNote,
  existingRuns,
  onConfirm,
  onCancel,
}: {
  providerLabel: string;
  model: string;
  durationSec: number | null;
  estimate: string | null;
  rateNote: string;
  existingRuns: number;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const minutes = durationSec != null ? durationSec / 60 : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-run-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-neutral-200 bg-white p-5 shadow-xl dark:border-neutral-800 dark:bg-neutral-950"
      >
        <h2 id="confirm-run-title" className="text-base font-semibold">
          Start transcription?
        </h2>

        <dl className="mt-4 space-y-2 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-neutral-500">Provider</dt>
            <dd className="text-right">
              {providerLabel} <span className="text-neutral-500">({model})</span>
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-neutral-500">Audio length</dt>
            <dd className="text-right">
              {minutes != null ? `${minutes.toFixed(1)} min` : "unknown"}
            </dd>
          </div>
          <div className="flex justify-between gap-4 border-t border-neutral-200 pt-2 dark:border-neutral-800">
            <dt className="font-medium">Estimated cost</dt>
            <dd className="text-right font-medium">{estimate ?? "unknown"}</dd>
          </div>
        </dl>

        <p className="mt-3 text-xs text-neutral-500">{rateNote}</p>

        {existingRuns > 0 && (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
            This file already has {existingRuns} run{existingRuns === 1 ? "" : "s"}. Transcribing
            again is charged again.
          </p>
        )}

        {durationSec == null && (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
            Audio length couldn&apos;t be determined, so there&apos;s no estimate for this file.
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            onClick={onCancel}
            className="rounded-lg border border-neutral-300 px-4 py-2 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
          >
            Cancel
          </button>
          <button
            ref={confirmRef}
            onClick={onConfirm}
            className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-neutral-100 dark:text-neutral-900"
          >
            Transcribe
          </button>
        </div>
      </div>
    </div>
  );
}

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

export default function JobDetail({ jobId }: { jobId: string }) {
  const rate = useRate();
  const [job, setJob] = useState<Job | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [notFound, setNotFound] = useState(false);
  const [postBusy, setPostBusy] = useState<"cleanup" | "translate" | null>(null);
  const [postError, setPostError] = useState<string | null>(null);
  /** Provider awaiting cost confirmation, or null when no dialog is open. */
  const [pending, setPending] = useState<ProviderInfo | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  const refetch = useCallback(async () => {
    const res = await fetch(`/api/jobs/${jobId}`);
    if (!res.ok) {
      setNotFound(true);
      return;
    }
    const data = await res.json();
    setJob(data.job);
    setRuns(data.runs);
    setSegments(data.segments);
    setActiveRunId((current) => current ?? data.runs[0]?.id ?? null);
  }, [jobId]);

  useEffect(() => {
    refetch();
    fetch("/api/providers")
      .then((r) => r.json())
      .then(setProviders);
  }, [refetch]);

  // Live progress over SSE; refetch segments when a run finishes.
  useEffect(() => {
    const source = new EventSource(`/api/jobs/${jobId}/stream`);
    source.onmessage = (event) => {
      const update = JSON.parse(event.data) as {
        runId: string;
        status: Run["status"];
        progress: number;
        error?: string | null;
      };
      setRuns((prev) => {
        const known = prev.some((r) => r.id === update.runId);
        if (!known) {
          refetch();
          return prev;
        }
        return prev.map((r) =>
          r.id === update.runId
            ? { ...r, status: update.status, progress: update.progress, error: update.error ?? r.error }
            : r
        );
      });
      if (update.status === "done") refetch();
      if (update.status !== "queued") setActiveRunId((cur) => cur ?? update.runId);
    };
    return () => source.close();
  }, [jobId, refetch]);

  const startRun = async (providerId: string) => {
    setPending(null);
    const res = await fetch(`/api/jobs/${jobId}/runs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: providerId }),
    });
    if (res.ok) {
      const { runId } = await res.json();
      setActiveRunId(runId);
    }
    await refetch();
  };

  const saveSegment = async (segmentId: string, text: string) => {
    const res = await fetch(`/api/segments/${segmentId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ edited_text: text }),
    });
    if (res.ok) {
      const updated = (await res.json()) as Segment;
      setSegments((prev) => prev.map((s) => (s.id === segmentId ? { ...s, ...updated } : s)));
    }
  };

  const postprocess = async (action: "cleanup" | "translate") => {
    if (!activeRunId) return;
    setPostBusy(action);
    setPostError(null);
    try {
      const res = await fetch(`/api/runs/${activeRunId}/postprocess`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const body = await res.json();
      if (!res.ok) setPostError(body.error ?? "Post-processing failed");
      await refetch();
    } catch (err) {
      setPostError(err instanceof Error ? err.message : "Post-processing failed");
    } finally {
      setPostBusy(null);
    }
  };

  const convertSegment = async (segment: Segment, direction: "zg2uni" | "uni2zg") => {
    const res = await fetch("/api/myanmar/convert", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: segment.edited_text ?? segment.text, direction }),
    });
    if (res.ok) {
      const { text } = await res.json();
      await saveSegment(segment.id, text);
    }
  };

  const activeRun = runs.find((r) => r.id === activeRunId) ?? null;
  const activeSegments = useMemo(
    () => segments.filter((s) => s.run_id === activeRunId),
    [segments, activeRunId]
  );
  const estimate = formatEstimate(job?.duration_sec, rate.usdPerMinute);

  if (notFound) return <p className="text-sm text-neutral-500">Job not found.</p>;
  if (!job) return <p className="text-sm text-neutral-500">Loading…</p>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-semibold">{job.filename}</h1>
        <p className="mt-1 text-sm text-neutral-500">
          {job.duration_sec != null &&
            `${Math.floor(job.duration_sec / 60)}:${String(
              Math.round(job.duration_sec % 60)
            ).padStart(2, "0")}`}
          {estimate && (
            <>
              {" · "}
              <span title={`${describeRate(rate)} Each run costs this again.`}>
                {estimate} per transcription run
              </span>
            </>
          )}
        </p>
      </div>

      <div className="sticky top-0 z-10 -mx-6 border-b border-neutral-200 bg-white/95 px-6 py-3 backdrop-blur dark:border-neutral-800 dark:bg-neutral-950/95">
        <audio
          ref={audioRef}
          controls
          preload="metadata"
          src={`/api/jobs/${jobId}/audio`}
          className="w-full"
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {providers.map((p) => (
          <button
            key={p.id}
            onClick={() => setPending(p)}
            disabled={!p.configured}
            title={p.configured ? undefined : "Configure in Settings first"}
            className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-neutral-700 dark:hover:bg-neutral-900"
          >
            Transcribe with {p.label}
          </button>
        ))}
      </div>

      {runs.length > 0 && (
        <div className="flex flex-wrap gap-2 border-b border-neutral-200 pb-2 dark:border-neutral-800">
          {runs.map((run) => (
            <button
              key={run.id}
              onClick={() => setActiveRunId(run.id)}
              className={`flex items-center gap-2 rounded-t-lg px-3 py-1.5 text-sm ${
                run.id === activeRunId
                  ? "bg-neutral-100 font-medium dark:bg-neutral-800"
                  : "text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
              }`}
            >
              {run.provider}
              <span className={`rounded-full px-2 py-0.5 text-[11px] ${STATUS_STYLES[run.status]}`}>
                {run.status}
              </span>
            </button>
          ))}
        </div>
      )}

      {activeRun && (
        <div className="space-y-4">
          {(activeRun.status === "running" ||
            activeRun.status === "queued" ||
            activeRun.status === "chunking") && (
            <div className="h-2 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
              <div
                className="h-full rounded-full bg-blue-500 transition-all"
                style={{ width: `${Math.max(5, activeRun.progress * 100)}%` }}
              />
            </div>
          )}

          {activeRun.status === "error" && (
            <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
              {activeRun.error}
            </p>
          )}

          {activeRun.status === "done" && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-neutral-500">Export:</span>
              {(["srt", "vtt", "txt", "json"] as const).map((format) => (
                <a
                  key={format}
                  href={`/api/runs/${activeRun.id}/export?format=${format}`}
                  className="rounded border border-neutral-300 px-2 py-1 uppercase text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900"
                >
                  {format}
                </a>
              ))}

              <span className="ml-4 text-neutral-500">Post-process:</span>
              <button
                onClick={() => postprocess("cleanup")}
                disabled={postBusy !== null}
                title="Punctuation and spacing pass — writes a separate layer, leaves the transcript untouched"
                className="rounded border border-neutral-300 px-2 py-1 text-neutral-600 hover:bg-neutral-50 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900"
              >
                {postBusy === "cleanup" ? "Cleaning up…" : "Clean up"}
              </button>
              <button
                onClick={() => postprocess("translate")}
                disabled={postBusy !== null}
                title="Burmese → English, one line per segment"
                className="rounded border border-neutral-300 px-2 py-1 text-neutral-600 hover:bg-neutral-50 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900"
              >
                {postBusy === "translate" ? "Translating…" : "Translate"}
              </button>
            </div>
          )}

          {postError && (
            <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
              {postError}
            </p>
          )}

          <ul className="space-y-1">
            {activeSegments.map((segment) => {
              const isActive =
                currentTime >= segment.start_sec && currentTime < segment.end_sec;
              return (
                <li
                  key={segment.id}
                  className={`flex gap-3 rounded-lg px-3 py-2 ${
                    isActive ? "bg-blue-50 dark:bg-blue-950/30" : ""
                  }`}
                >
                  <button
                    onClick={() => {
                      const audio = audioRef.current;
                      if (audio) {
                        audio.currentTime = segment.start_sec;
                        audio.play();
                      }
                    }}
                    className="mt-1 shrink-0 font-mono text-xs text-neutral-400 hover:text-blue-600"
                    title="Jump to this segment"
                  >
                    {formatClock(segment.start_sec)}
                  </button>
                  <div className="min-w-0 flex-1">
                    <AutoGrowTextarea
                      key={`${segment.id}-${segment.edited_text ?? segment.text}`}
                      defaultValue={segment.edited_text ?? segment.text}
                      onCommit={(value) => saveSegment(segment.id, value)}
                      className="font-myanmar w-full resize-none overflow-hidden rounded border border-transparent bg-transparent px-2 py-1 text-[15px] leading-loose hover:border-neutral-200 focus:border-blue-400 focus:outline-none dark:hover:border-neutral-700"
                    />
                    {/* Editorial layer, read-only — the textarea above stays the
                        source of truth so a cleanup pass never eats an edit. */}
                    {segment.cleaned_text && (
                      <p className="font-myanmar px-2 py-1 text-[15px] leading-loose text-neutral-600 dark:text-neutral-400">
                        <span className="mr-2 font-sans text-[10px] uppercase tracking-wide text-neutral-400">
                          clean
                        </span>
                        {segment.cleaned_text}
                      </p>
                    )}
                    {segment.translation && (
                      <p className="px-2 py-1 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
                        <span className="mr-2 text-[10px] uppercase tracking-wide text-neutral-400">
                          en
                        </span>
                        {segment.translation}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col gap-1 opacity-0 transition-opacity [li:hover_&]:opacity-100">
                    <button
                      onClick={() => convertSegment(segment, "zg2uni")}
                      className="rounded border border-neutral-200 px-1.5 text-[10px] text-neutral-500 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
                      title="Convert Zawgyi → Unicode"
                    >
                      Z→U
                    </button>
                    <button
                      onClick={() => convertSegment(segment, "uni2zg")}
                      className="rounded border border-neutral-200 px-1.5 text-[10px] text-neutral-500 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
                      title="Convert Unicode → Zawgyi"
                    >
                      U→Z
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>

          {activeRun.status === "done" && activeSegments.length === 0 && (
            <p className="text-sm text-neutral-500">The provider returned no speech segments.</p>
          )}
        </div>
      )}

      {runs.length === 0 && (
        <p className="text-sm text-neutral-500">
          No transcription runs yet — pick a provider above to start one.
        </p>
      )}

      {pending && (
        <ConfirmRunDialog
          providerLabel={pending.label}
          model={pending.model}
          durationSec={job.duration_sec}
          estimate={estimate}
          rateNote={describeRate(rate)}
          existingRuns={runs.length}
          onConfirm={() => startRun(pending.id)}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}
