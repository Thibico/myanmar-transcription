import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export const DATA_DIR = path.join(process.cwd(), "data");
export const UPLOADS_DIR = path.join(DATA_DIR, "uploads");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  id           TEXT PRIMARY KEY,
  filename     TEXT NOT NULL,
  path         TEXT NOT NULL,
  mime         TEXT NOT NULL,
  bytes        INTEGER NOT NULL,
  duration_sec REAL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  status       TEXT NOT NULL DEFAULT 'uploaded' -- uploaded|ready|error
);

CREATE TABLE IF NOT EXISTS runs (
  id           TEXT PRIMARY KEY,
  job_id       TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  provider     TEXT NOT NULL,
  model        TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'queued', -- queued|chunking|running|done|error
  error        TEXT,
  progress     REAL NOT NULL DEFAULT 0,
  chunks_total INTEGER NOT NULL DEFAULT 0,
  chunks_done  INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at  TEXT
);

CREATE TABLE IF NOT EXISTS segments (
  id           TEXT PRIMARY KEY,
  run_id       TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  idx          INTEGER NOT NULL,
  start_sec    REAL NOT NULL,
  end_sec      REAL NOT NULL,
  text         TEXT NOT NULL,
  edited_text  TEXT,
  cleaned_text TEXT,
  translation  TEXT
);

CREATE INDEX IF NOT EXISTS idx_runs_job ON runs(job_id);
CREATE INDEX IF NOT EXISTS idx_segments_run ON segments(run_id, idx);
`;

function open(): Database.Database {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const db = new Database(path.join(DATA_DIR, "app.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  // Startup sweep: any run left mid-flight by a previous process is dead —
  // mark it errored so the UI never shows a stuck spinner.
  db.prepare(
    `UPDATE runs SET status = 'error', error = 'interrupted by server restart', finished_at = datetime('now')
     WHERE status IN ('queued', 'chunking', 'running')`
  ).run();
  // Drop runs from providers that no longer exist (the Whisper-family ones,
  // removed because none could transcribe Burmese). Their provider id would no
  // longer resolve, leaving dangling tabs in the UI. Segments cascade.
  db.prepare(`DELETE FROM runs WHERE provider NOT IN ('google')`).run();
  return db;
}

// Survive Next.js dev-server HMR: keep one connection per process.
const globalForDb = globalThis as unknown as { __appDb?: Database.Database };

export function getDb(): Database.Database {
  if (!globalForDb.__appDb) globalForDb.__appDb = open();
  return globalForDb.__appDb;
}

export interface JobRow {
  id: string;
  filename: string;
  path: string;
  mime: string;
  bytes: number;
  duration_sec: number | null;
  created_at: string;
  status: "uploaded" | "ready" | "error";
}

export interface RunRow {
  id: string;
  job_id: string;
  provider: string;
  model: string;
  status: "queued" | "chunking" | "running" | "done" | "error";
  error: string | null;
  progress: number;
  chunks_total: number;
  chunks_done: number;
  created_at: string;
  finished_at: string | null;
}

export interface SegmentRow {
  id: string;
  run_id: string;
  idx: number;
  start_sec: number;
  end_sec: number;
  text: string;
  edited_text: string | null;
  cleaned_text: string | null;
  translation: string | null;
}
