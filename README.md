# Myanmar Audio Transcription

A locally-run web app for transcribing Myanmar-language (Burmese) audio:
upload a file, run it through Google Speech-to-Text, then correct the
timestamped transcript against synced audio and export it.

## Why Google only

Burmese is one of the weakest languages in the Whisper model family, so the
Whisper-based providers this app originally shipped with were removed rather
than left in as misleading options. Tested against a 106-second Burmese news
clip:

| Provider | Result |
|---|---|
| OpenAI `whisper-1` | Rejects `language=my` outright (HTTP 400 `unsupported_language`); auto-detection identifies the audio as Thai and drops ~30s |
| Groq `whisper-large-v3` | Identifies Burmese and gets the content roughly right, but writes it out phonetically in **Latin script** — 0% Myanmar characters |
| Local `faster-whisper large-v3` | 0% Myanmar characters, English fragments; ran at 0.04× realtime on CPU |

Running the same model locally rules out API-side restrictions — the
limitation is the model family, which is also why OpenAI excludes Burmese
from its supported-language list. Google's Chirp 2 documents real `my-MM`
support and returns native Myanmar script.

## Setup

Requirements: Node 22+, and `ffmpeg`/`ffprobe` on PATH (**required** — used
to probe duration, normalize to 16 kHz mono, and split long files).

```bash
npm install
npm run dev
# open http://localhost:3000
```

Then open **Settings** and add your Google service-account credentials.
See `GCP-SETUP.local.md` for step-by-step instructions on creating the
project, enabling the API, and downloading the key.

**Region matters.** Chirp 2 ships in `us-central1` / `europe-west4` /
`asia-southeast1`; Burmese is offered in `asia-southeast1` / `europe-west4` /
`eu`. Only the overlap works, so the default is `asia-southeast1` (also the
closest region to Myanmar). `us-central1` — Google's usual default — fails.

Every setting also falls back to an environment variable
(`GOOGLE_SA_JSON`, `GOOGLE_PROJECT_ID`, `GOOGLE_REGION`, `GOOGLE_MODEL`,
`ANTHROPIC_API_KEY`) when nothing is saved in the UI.

## Usage

1. Drop a Burmese audio file on the home page (mp3, wav, m4a, ogg, flac…).
2. Open the job and click **Transcribe with Google STT v2**.
3. Watch progress live; when done, click any timestamp to seek the audio,
   and edit segment text in place (saved on blur — the raw transcript is
   kept alongside your edit).
4. Optionally run **Clean up** (Burmese punctuation and spacing) or
   **Translate** (Burmese → English). Both need an Anthropic key and write
   to separate columns, so the verbatim transcript is never overwritten.
5. Export as SRT, VTT, TXT, or JSON.

### Two transcript layers

Burmese has no reliable interword spacing, so raw ASR output is hard to
search or subtitle even when the audio decoding is fine. Each segment
therefore carries a **verbatim** layer (`text`, plus your manual
`edited_text`) and an **editorial** layer (`cleaned_text`, `translation`)
that the Claude passes populate on demand. Exports use the verbatim layer;
JSON export includes all four.

Text handling: every segment is NFC-normalized and auto-converted from
Zawgyi to Unicode when detected (`is-zawgyi` + Rabbit). Each segment row
also has manual Z→U / U→Z buttons for pasted-in text. Burmese renders in
Noto Sans Myanmar.

## Long files

Google's synchronous `recognize` accepts 10 MB or 1 minute of audio,
whichever comes first. Longer uploads are normalized to 16 kHz mono FLAC,
then split on silence into sub-55-second chunks and transcribed in sequence
with timestamps stitched back onto the original timeline. No GCS bucket is
needed at any length.

Normalization is not cosmetic — feeding a raw 48 kHz stereo upload straight
to a provider produced measurably worse transcripts than the same audio
downmixed first.

When no silence falls inside a chunk's window the splitter hard-cuts at the
limit. This is the common case, not a corner case: continuous Burmese news
speech regularly runs a minute without a detectable pause.

## Security note

API keys and the service-account JSON are stored **in plaintext** in
`./data/app.db` (gitignored, local disk). This is a deliberate choice for a
single-user app that runs only on your own machine — do not deploy this
anywhere public as-is.

## Roadmap

- `batchRecognize` + GCS staging as an alternative to chunking for very long
  recordings.
- Speaker diarization (Chirp 2 does not support it; Chirp 3 does not list
  Burmese for it either, so this needs a separate model or service).

Adding a provider is one file implementing `TranscriptionProvider`
(`lib/providers/types.ts`) plus a registry entry (`lib/providers/index.ts`).

## Implementation notes

- Next.js 16 (App Router) + TypeScript + Tailwind; all API work happens in
  Node route handlers.
- SQLite via `better-sqlite3` at `./data/app.db`; uploads under
  `./data/uploads/`, transient chunks under `./data/chunks/<runId>/`.
- Transcription runs execute in an in-process queue (concurrency 1) with
  retry/backoff on 429/5xx; progress streams to the UI over SSE per chunk.
  Runs left mid-flight by a server restart are marked errored on startup.
- Google access tokens are minted from the service-account JSON and cached
  for 45 minutes, so a 40-chunk file does not pay 40 token exchanges.
- Chunk cuts re-encode rather than stream-copy: `-c copy` trims FLAC audio
  data correctly but leaves the original duration in the STREAMINFO header,
  so every chunk would advertise the full file's length and be rejected
  against the 60-second sync limit.
- Google's `myanmar-tools` npm package ships unbuilt source (its published
  `index.js` requires a `build_node/` directory that isn't in the tarball),
  so Zawgyi detection uses `is-zawgyi` instead.
