# Myanmar Audio Transcription

A locally-run web app for transcribing Myanmar-language (Burmese) audio:
upload a file, run it through an ASR provider, then correct the timestamped
transcript against synced audio and export it.

Burmese ASR is noticeably error-prone across every provider, so the app is
built around comparing providers, editing segments with the audio right
there, and normalizing the Zawgyi/Unicode encoding split.

## Setup

Requirements: Node 22+, and `ffmpeg`/`ffprobe` on PATH (optional but
recommended — used to probe audio duration now, and required for long-file
chunking when that lands).

```bash
npm install
npm run dev
# open http://localhost:3000
```

Then open **Settings** and paste your [Groq API key](https://console.groq.com)
(or put `GROQ_API_KEY=...` in `.env.local` — it's picked up automatically).
Use **Test connection** to confirm the key works.

## Usage

1. Drop a Burmese audio file on the home page (mp3, wav, m4a, ogg, flac…).
2. Open the job and click **Transcribe with Groq Whisper**.
3. Watch progress live; when done, click any timestamp to seek the audio,
   and edit segment text in place (saved on blur — the raw transcript is
   kept alongside your edit).
4. Export as SRT, VTT, TXT, or JSON.

Text handling: every segment is NFC-normalized and auto-converted from
Zawgyi to Unicode when detected (`is-zawgyi` + Rabbit). Each segment row
also has manual Z→U / U→Z buttons for pasted-in text. Burmese renders in
Noto Sans Myanmar.

> **Note on file size:** files over the provider's upload cap (25MB for
> Groq) currently fail with a clear message — silence-aware chunking for
> long recordings is on the roadmap below.

## Security note

API keys are stored **in plaintext** in `./data/app.db` (gitignored, local
disk). This is a deliberate choice for a single-user app that runs only on
your own machine — do not deploy this anywhere public as-is.

## Roadmap

- **OpenAI provider** (`whisper-1` with `verbose_json`) + side-by-side
  provider compare view.
- **Long-file support**: ffmpeg 16kHz-mono normalization + silence-aware
  chunking with stitched timestamps.
- **Google Cloud STT v2** (`chirp_2`, default region `asia-southeast1`):
  inline `recognize` without a GCS bucket, `batchRecognize` + GCS with one.
- **Claude post-processing**: punctuation/spelling cleanup pass and
  Burmese→English translation per run.
- **Local faster-whisper** as an offline provider.

Adding a provider is one file implementing `TranscriptionProvider`
(`lib/providers/types.ts`) plus a registry entry (`lib/providers/index.ts`).

## Implementation notes

- Next.js 16 (App Router) + TypeScript + Tailwind; all API work happens in
  Node route handlers.
- SQLite via `better-sqlite3` at `./data/app.db`; uploads under
  `./data/uploads/`.
- Transcription runs execute in an in-process queue (concurrency 1) with
  retry/backoff on 429/5xx; progress streams to the UI over SSE. Runs left
  mid-flight by a server restart are marked errored on startup.
- Google's `myanmar-tools` npm package ships unbuilt source (its published
  `index.js` requires a `build_node/` directory that isn't in the tarball),
  so Zawgyi detection uses `is-zawgyi` instead.
