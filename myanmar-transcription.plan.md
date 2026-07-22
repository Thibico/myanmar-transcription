# Myanmar Audio Transcription — Local Web App

## Context

`/Users/yan/Coding_work/myanmar-transcription` is an empty git repo. The goal is a
locally-run Next.js app for transcribing Myanmar-language audio: upload a file,
pick one or more ASR providers, get back a timestamped Burmese transcript that can
be corrected, cleaned up, translated, and exported.

Burmese ASR is noticeably error-prone across every provider, which drives three of
the requirements: run the same file through several backends and compare them
side-by-side, edit segments against synced audio, and offer an optional LLM cleanup
pass. Burmese also has the Zawgyi/Unicode encoding split, so output must be
normalized and rendered in a real Myanmar font.

Single user, no auth, no deployment target — it runs on this machine via
`npm run dev`. `ffmpeg` (`/usr/local/bin/ffmpeg`) and Node v22.18.0 are already
installed.

### Decisions already made
- **Providers (v1):** OpenAI Whisper API, Groq `whisper-large-v3`, Google Cloud STT v2.
  Local faster-whisper is **deferred** — but the provider interface must accommodate it.
- **Storage:** SQLite (`better-sqlite3`) + audio files on disk under `./data/`.
- **Long audio:** ffmpeg silence-aware chunking + background job queue with progress.
- **Google STT:** inline `recognize` when no GCS bucket is configured; `batchRecognize`
  + GCS staging when one is.
- **Post-processing:** Claude cleanup pass, English translation, Zawgyi→Unicode
  normalization + Myanmar font rendering.
- **Output:** segment editor with audio sync, SRT/VTT/TXT/JSON export, provider compare.

---

## Architecture

```
app/
  layout.tsx                    Noto Sans Myanmar via next/font/google
  page.tsx                      Upload + job list
  jobs/[id]/page.tsx            Job detail: audio player, segment editor, compare
  settings/page.tsx             API keys + per-provider model/region options
  api/
    jobs/route.ts               POST create job (multipart upload), GET list
    jobs/[id]/route.ts          GET job + runs + segments, DELETE
    jobs/[id]/runs/route.ts     POST start a run for a given provider
    jobs/[id]/stream/route.ts   GET SSE progress feed
    segments/[id]/route.ts      PATCH edited_text
    runs/[id]/postprocess/route.ts  POST { action: 'cleanup' | 'translate' }
    runs/[id]/export/route.ts   GET ?format=srt|vtt|txt|json
    settings/route.ts           GET (masked) / PUT
lib/
  db.ts                         better-sqlite3 singleton + migrations
  settings.ts                   typed get/set over the settings table
  audio/probe.ts                ffprobe → duration, codec, channels
  audio/chunk.ts                ffmpeg normalize + silence-aware split
  providers/types.ts            TranscriptionProvider interface
  providers/openai.ts
  providers/groq.ts
  providers/google.ts
  providers/index.ts            registry keyed by provider id
  queue.ts                      in-process job runner + EventEmitter for SSE
  postprocess/cleanup.ts        Claude punctuation/spelling pass
  postprocess/translate.ts      Claude Burmese→English
  myanmar.ts                    Zawgyi detect + convert, text normalize
  export.ts                     segments → srt/vtt/txt/json
data/                           gitignored: app.db, uploads/, chunks/
```

Stack: Next.js 16 App Router + TypeScript + Tailwind + shadcn/ui. `better-sqlite3`
and all provider calls run in Node route handlers (`export const runtime = 'nodejs'`).

### Schema (`lib/db.ts`)

```sql
settings(key TEXT PRIMARY KEY, value TEXT)

jobs(id TEXT PK, filename, path, mime, bytes, duration_sec REAL,
     created_at, status)                    -- status: uploaded|ready|error

runs(id TEXT PK, job_id, provider, model, status, error,
     progress REAL, chunks_total INT, chunks_done INT,
     created_at, finished_at)               -- status: queued|chunking|running|done|error

segments(id TEXT PK, run_id, idx INT, start_sec REAL, end_sec REAL,
         text, edited_text, cleaned_text, translation)
```

One job = one uploaded file; N runs per job (one per provider) is what makes the
compare view fall out naturally.

### Provider interface (`lib/providers/types.ts`)

```ts
export interface TranscriptionProvider {
  id: 'openai' | 'groq' | 'google';
  label: string;
  maxChunkBytes: number;      // 25MB for openai/groq
  maxChunkSeconds: number;    // 60 for google inline, ~600 otherwise
  isConfigured(s: Settings): boolean;
  transcribeChunk(file: string, opts: { languageCode: string; offsetSec: number })
    : Promise<Segment[]>;     // timestamps already offset into the full timeline
}
```

Adding local faster-whisper later means one new file implementing this interface
plus a registry entry — no changes elsewhere.

**Provider notes to get right during implementation:**
- **OpenAI** — `POST https://api.openai.com/v1/audio/transcriptions`,
  model `whisper-1` with `response_format=verbose_json` (needed for segment
  timestamps; `gpt-4o-transcribe` does not return them), `language=my`.
- **Groq** — `POST https://api.groq.com/openai/v1/audio/transcriptions`,
  `whisper-large-v3`, `response_format=verbose_json`, `language=my`. Same request
  shape as OpenAI, so share a helper.
- **Google STT v2** — service-account JSON pasted in settings; mint an access token
  with `google-auth-library`. `POST .../v2/projects/{project}/locations/{region}/recognizers/_:recognize`
  with inline base64 content when no bucket is set (hard 60s/10MB per request →
  force 55s chunks), otherwise upload chunks to GCS and use `:batchRecognize`.
  `languageCodes: ['my-MM']`, model `chirp_2` (settings-configurable, default region
  `us-central1`), `enableWordTimeOffsets: true`. Verify the model/region pair
  actually accepts `my-MM` against the live API before committing to the default.

### Chunking (`lib/audio/chunk.ts`)

1. Normalize once: `ffmpeg -i in -ac 1 -ar 16000 -c:a flac out.flac` (16kHz mono is
   what every provider wants, and it shrinks most inputs well under the size caps).
2. If the normalized file fits the provider's limits, use it whole.
3. Otherwise detect silences (`-af silencedetect=n=-35dB:d=0.5`), pick split points
   nearest each target boundary, and cut with `-ss/-to -c copy`. Record each chunk's
   absolute start so segment timestamps can be offset on stitch.

### Job queue (`lib/queue.ts`)

In-process, concurrency 1 per run, module-level singleton. Each run: chunk → loop
chunks → write segments incrementally → update `progress` → emit on an EventEmitter
that the SSE route subscribes to. On restart, any run left `running` is marked
`error` so the UI is never stuck. Retry with backoff on 429/5xx.

### Myanmar text handling (`lib/myanmar.ts`)

- `myanmar-tools` (Google's `ZawgyiDetector`) to score each segment; `rabbit-node`
  to convert when the Zawgyi score is high. Providers do occasionally emit Zawgyi.
- Normalize to NFC, collapse whitespace.
- Render with `next/font/google` Noto Sans Myanmar; add a manual
  Zawgyi↔Unicode toggle in the segment editor for pasted-in text.

### Post-processing (`lib/postprocess/`)

Both use the Anthropic SDK (`@anthropic-ai/sdk`) with a key from settings, model
`claude-opus-4-8`. Batch ~20 segments per request, ask for strict JSON keyed by
segment index so boundaries are preserved, write results into `cleaned_text` /
`translation`. Both are explicit user-triggered buttons, never automatic. Before
writing these, load the `claude-api` skill for current API details.

### UI

- **Upload page** — drag-drop, provider checkboxes (disabled with a "configure in
  settings" hint when unconfigured), job list with status pills.
- **Job detail** — sticky `<audio>` player on top; below it a run tab per provider
  plus a "Compare" tab showing runs in side-by-side columns aligned by time.
  Segment rows: timestamp, editable Burmese text, optional cleanup/translation
  columns. Clicking a row seeks the player; the active segment highlights during
  playback. Progress bar driven by SSE while running.
- **Settings** — one card per provider: OpenAI key, Groq key, Google SA JSON +
  project/region/model + optional GCS bucket, Anthropic key. Keys are masked on GET
  and only overwritten when a non-mask value is submitted. Test-connection button
  per provider.

### Secrets

Keys live in the SQLite `settings` table under `./data/`, which is gitignored. This
is a local single-user app so they are stored in plaintext — note it in the README
rather than pretending otherwise. `.env.local` is supported as a fallback/seed for
each key so an existing `GROQ_API_KEY` can be picked up automatically.

---

## Build order

1. `create-next-app` (TS, Tailwind, App Router, `--yes`), shadcn init, `.gitignore` for `data/`.
2. `lib/db.ts` + schema + `lib/settings.ts`; settings page and API.
3. Upload route + jobs list + `lib/audio/probe.ts`.
4. Provider interface + Groq provider (simplest, likely already have a key) + queue + SSE.
5. Job detail page: player + segment list + progress.
6. OpenAI provider; then chunking for long files; then Google (inline first, GCS second).
7. Compare tab, segment editing, export.
8. Myanmar normalization, then Claude cleanup + translation.
9. README with setup steps.

---

## Verification

- `npm run dev`, open `http://localhost:3000`.
- Settings: save a Groq key, hit test-connection, reload and confirm it persists and
  displays masked.
- Short clip (<1 min Burmese audio): upload, run Groq, confirm Burmese segments with
  sane timestamps appear and clicking one seeks the audio.
- Long file (>25MB / >30 min): confirm chunking kicks in, the progress bar advances
  chunk by chunk, and stitched timestamps stay monotonic to the end of the file —
  spot-check that a segment near the end lines up with the audio.
- Run the same file through all three providers; the Compare tab should show three
  aligned columns.
- Export SRT and open it in VLC alongside the audio to confirm sync and that Burmese
  renders.
- Restart the dev server mid-run: the stuck run should show `error`, not spin forever.
- Cleanup + translate on one run; confirm segment count is unchanged and only
  `cleaned_text`/`translation` are populated.
- Force failures: bad API key → readable error on the run, not a crash; unsupported
  file type → rejected at upload.
