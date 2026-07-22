import { EventEmitter } from "node:events";
import fs from "node:fs";
import crypto from "node:crypto";
import { getDb, type JobRow, type RunRow } from "./db";
import { getProvider } from "./providers";
import { normalizeMyanmarText } from "./myanmar";

export interface RunEvent {
  jobId: string;
  runId: string;
  status: RunRow["status"];
  progress: number;
  error?: string | null;
}

interface Queue {
  emitter: EventEmitter;
  chain: Promise<void>;
}

// One in-process queue per server, surviving dev HMR. Runs execute strictly
// one at a time (concurrency 1) by chaining onto `chain`.
const globalForQueue = globalThis as unknown as { __runQueue?: Queue };

function getQueue(): Queue {
  if (!globalForQueue.__runQueue) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(50);
    globalForQueue.__runQueue = { emitter, chain: Promise.resolve() };
  }
  return globalForQueue.__runQueue;
}

export function runEvents(): EventEmitter {
  return getQueue().emitter;
}

function emit(event: RunEvent) {
  getQueue().emitter.emit("run", event);
}

function updateRun(runId: string, fields: Partial<RunRow>) {
  const sets = Object.keys(fields)
    .map((k) => `${k} = ?`)
    .join(", ");
  getDb()
    .prepare(`UPDATE runs SET ${sets} WHERE id = ?`)
    .run(...Object.values(fields), runId);
}

const RETRYABLE = (status?: number) =>
  status === 429 || (status !== undefined && status >= 500);

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  const delays = [2000, 4000, 8000];
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (attempt < delays.length && RETRYABLE(status)) {
        await new Promise((r) => setTimeout(r, delays[attempt]));
        continue;
      }
      throw err;
    }
  }
}

async function executeRun(runId: string): Promise<void> {
  const db = getDb();
  const run = db.prepare("SELECT * FROM runs WHERE id = ?").get(runId) as RunRow | undefined;
  if (!run || run.status !== "queued") return; // deleted or swept while waiting
  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(run.job_id) as JobRow;
  const provider = getProvider(run.provider);

  const fail = (message: string) => {
    updateRun(runId, { status: "error", error: message, finished_at: new Date().toISOString() });
    emit({ jobId: run.job_id, runId, status: "error", progress: run.progress, error: message });
  };

  if (!provider) return fail(`Unknown provider "${run.provider}"`);
  if (!fs.existsSync(job.path)) return fail("Uploaded audio file is missing on disk");
  if (job.bytes > provider.maxChunkBytes) {
    return fail(
      `File is ${(job.bytes / 1024 / 1024).toFixed(1)}MB, over the ${Math.round(
        provider.maxChunkBytes / 1024 / 1024
      )}MB ${provider.label} limit — chunking for long files lands in a follow-up release`
    );
  }

  updateRun(runId, { status: "running", progress: 0.05, chunks_total: 1, chunks_done: 0 });
  emit({ jobId: run.job_id, runId, status: "running", progress: 0.05 });

  try {
    const segments = await withRetry(() =>
      provider.transcribeChunk(job.path, { languageCode: "my", offsetSec: 0 })
    );

    const insert = db.prepare(
      `INSERT INTO segments (id, run_id, idx, start_sec, end_sec, text)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    db.transaction(() => {
      db.prepare("DELETE FROM segments WHERE run_id = ?").run(runId);
      segments.forEach((s, idx) => {
        const text = normalizeMyanmarText(s.text);
        if (!text) return;
        insert.run(crypto.randomUUID(), runId, idx, s.startSec, s.endSec, text);
      });
    })();

    updateRun(runId, {
      status: "done",
      progress: 1,
      chunks_done: 1,
      finished_at: new Date().toISOString(),
    });
    emit({ jobId: run.job_id, runId, status: "done", progress: 1 });
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

/** Create a run row and schedule it. Returns the new run id. */
export function enqueueRun(jobId: string, providerId: string): string {
  const provider = getProvider(providerId);
  if (!provider) throw new Error(`Unknown provider "${providerId}"`);
  const runId = crypto.randomUUID();
  getDb()
    .prepare("INSERT INTO runs (id, job_id, provider, model) VALUES (?, ?, ?, ?)")
    .run(runId, jobId, providerId, provider.model);
  emit({ jobId, runId, status: "queued", progress: 0 });

  const q = getQueue();
  q.chain = q.chain.then(() => executeRun(runId)).catch(() => {});
  return runId;
}
