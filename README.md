# Myanmar Audio Transcription

A locally-run web app for transcribing Myanmar-language (Burmese) audio:
upload a file, transcribe it with Google Speech-to-Text, correct the
timestamped transcript against synced audio, optionally clean it up and
translate it, then export subtitles or plain text.

Runs entirely on your own machine. No auth, no deployment, single user.

---

## Contents

- [Why Google only](#why-google-only)
- [Requirements](#requirements)
- [Install](#install)
- [Google Cloud setup](#google-cloud-setup) — do this once
- [Configuration](#configuration)
- [Using the app](#using-the-app)
- [The two transcript layers](#the-two-transcript-layers)
- [Long files and chunking](#long-files-and-chunking)
- [Troubleshooting](#troubleshooting)
- [Cost](#cost)
- [Security](#security)
- [Implementation notes](#implementation-notes)

---

## Why Google only

Burmese is one of the weakest languages in the Whisper model family, so the
Whisper-based providers this app originally shipped with were removed rather
than left in as options that quietly produce garbage. Measured against a
106-second Burmese news clip:

| Provider | Myanmar script | What it actually returned |
|---|---|---|
| OpenAI `whisper-1` | **0%** | Rejects `language=my` outright (HTTP 400 `unsupported_language`); auto-detection identifies the audio as Thai and drops ~30s |
| Groq `whisper-large-v3` | **0%** | Identifies Burmese and gets the content roughly right, but writes it phonetically in Latin script |
| Local `faster-whisper large-v3` | **0%** | English fragments; ran at 0.04× realtime on CPU |
| **Google STT v2 `chirp_2`** | **100%** | 1111 Myanmar characters, 185 spaces, zero Latin |

Running the same model locally rules out API-side restrictions — the
limitation is the model family, which is also why OpenAI excludes Burmese
from its supported-language list.

---

## Requirements

- **Node 22+**
- **ffmpeg and ffprobe** on `PATH` — required, not optional. Used to probe
  duration, normalize audio, and split long files.
  (`brew install ffmpeg` on macOS.)
- A **Google Cloud account** with billing enabled (the free tier covers
  light use, but billing must still be switched on).

Verify ffmpeg is present:

```bash
ffmpeg -version && ffprobe -version
```

---

## Install

```bash
npm install
npm run dev
# open http://localhost:3000
```

The app creates `./data/` on first run for the SQLite database and uploaded
audio. Both are gitignored.

---

## Google Cloud setup

Do this once, before first use. Takes about 10 minutes.

### 1. Create a project

Go to <https://console.cloud.google.com/projectcreate>.

Note the **Project ID** — this is the lowercase identifier (e.g.
`myanmar-transcription`), **not** the display name and **not** the project
number. If you can't find it later, it's also inside the key file you
download in step 4, as the `project_id` field.

### 2. Enable billing

<https://console.cloud.google.com/billing> → link a billing account to the
project.

Required even for free-tier usage. Without it the API returns
`403 SERVICE_DISABLED`.

### 3. Enable the Speech-to-Text API

<https://console.cloud.google.com/apis/library/speech.googleapis.com>

Select your project and click **Enable**. Wait for it to finish — a newly
enabled API can take a minute to propagate.

### 4. Create a service account and download its key

<https://console.cloud.google.com/iam-admin/serviceaccounts>

1. **Create service account**, name it something like `transcription-app`.
2. Grant the role **Cloud Speech Editor** (`roles/speech.editor`).

   > ⚠️ **Not "Cloud Speech-to-Text Service Agent"**, even though it's the
   > top hit when you search "speech to text user". That role lets *Google's
   > own* service account reach your GCS buckets — it grants no permission
   > to call `recognize`. Cloud Speech Editor is the least-privilege
   > predefined role that includes `speech.recognizers.recognize`.

3. **Done**, then open the account → **Keys** → **Add key** → **Create new
   key** → **JSON**.
4. The file downloads automatically. Move it somewhere sensible — the repo's
   `keys/` directory is gitignored for exactly this purpose.

**This file is a credential.** Anyone holding it can spend against your
billing account. Never commit it. If it leaks, delete the key from the same
Keys tab.

### 5. Region — the one setting you can't guess

Chirp 2 and Burmese are each available in a limited set of regions, and only
two have **both**:

| | Regions |
|---|---|
| Chirp 2 available | `us-central1`, `europe-west4`, `asia-southeast1` |
| Burmese `my-MM` available | `asia-southeast1`, `europe-west4`, `eu` |
| **Both** | **`asia-southeast1`**, `europe-west4` |

Use **`asia-southeast1`** (Singapore) — it's the default, and the closest
region to Myanmar. `us-central1` **will not work** despite being Google's
usual default and the region most documentation examples use: Chirp 2 exists
there, Burmese does not.

---

## Configuration

Settings can come from the **Settings page** or from a **`.env` file**. The
UI wins where both are set; `.env` acts as the fallback.

Copy `.env.example` to `.env` to get started.

| Setting | Env var | Default | Notes |
|---|---|---|---|
| Service account | `GOOGLE_APPLICATION_CREDENTIALS` | — | **Path** to the JSON file. Easiest option. |
| Service account (inline) | `GOOGLE_SA_JSON` | — | The whole JSON on one line. Only if you can't keep a file around — easy to corrupt. |
| Project ID | `GOOGLE_PROJECT_ID` | from the key's `project_id` | Usually omit it and let the key supply it. |
| Region | `GOOGLE_REGION` | `asia-southeast1` | See the region table above. |
| Model | `GOOGLE_MODEL` | `chirp_2` | |
| Anthropic key | `ANTHROPIC_API_KEY` | — | Only needed for Clean up / Translate. |
| Rate override | `GOOGLE_USD_PER_MINUTE` | live catalog, else `0.016` | Display only — never affects what Google bills. See [Cost](#cost). |
| Pinned price SKU | `GOOGLE_PRICE_SKU_ID` | best guess | Which catalog SKU to price against. |

A minimal `.env` is two lines:

```bash
GOOGLE_APPLICATION_CREDENTIALS=/absolute/path/to/service-account.json
ANTHROPIC_API_KEY=sk-ant-...            # optional
```

Restart the dev server after editing `.env` — Next.js reads it at startup.

**Verify it works:** open **Settings** and click **Test connection** under
Google. It mints a token and lists recognizers, so it catches a bad key,
wrong project, wrong region, or a disabled API *before* you spend anything
on transcription. Green means you're ready.

---

## Using the app

### 1. Upload

On the home page, drag an audio file onto the drop zone or click to browse.
Accepts mp3, wav, m4a, mp4, aac, ogg, oga, opus, flac, webm, amr.

The file is copied into `./data/uploads/` and probed for duration. There is
no length or size limit — long files are chunked automatically.

Uploaded files appear in the **Jobs** list below, with duration, size, and
run count. Click one to open it.

### 2. Transcribe

On the job page:

- The **audio player** sits at the top and stays visible as you scroll.
- Click **Transcribe with Google STT v2**. A dialog shows the audio length
  and estimated cost, and warns you if the file already has runs — since
  transcribing again is charged again. Nothing is spent until you confirm.
  (Enter confirms, Escape cancels.)

Progress streams live. For a long file you'll see the status move through
`chunking` → `running`, with the progress bar advancing once per chunk as
each one comes back.

You can start more than one run on the same file — each appears as its own
tab, so you can re-transcribe after changing settings and compare.

### 3. Correct the transcript

Each row is one segment:

- **Click the timestamp** to seek the audio to that segment and play it.
- The currently-playing segment highlights as the audio moves.
- **Click the text** to edit it. Changes save when you click away.
- Hover a row for **Z→U / U→Z** buttons, which convert between Zawgyi and
  Unicode. Output is auto-converted already; these are for text you paste in
  yourself.

Your edits never overwrite the original — the raw transcript is kept
alongside, so you can always see what the recogniser actually said.

### 4. Clean up and translate (optional)

Once a run finishes, two buttons appear beside the export links. Both
require an Anthropic API key.

- **Clean up** — adds Burmese sentence punctuation (`။`, `၊`), applies
  consistent phrase spacing, and fixes obvious recogniser spelling errors.
  Worth running: Google returns essentially no sentence punctuation, which
  makes raw output hard to read, search, or subtitle.
- **Translate** — Burmese → English, one line per segment.

Both write to their own fields and appear as extra lines under each segment,
labelled `clean` and `en`. Neither touches your transcript or your edits.
Segment boundaries are preserved exactly, so timestamps stay aligned.

These run over the whole transcript in batches and can take a minute or two
on a long file.

### 5. Export

| Format | Use for |
|---|---|
| **SRT** | Subtitles — VLC, YouTube, most editors |
| **VTT** | Web video (`<track>` elements) |
| **TXT** | Plain transcript, one segment per line |
| **JSON** | Everything — timestamps plus all four text fields |

SRT, VTT and TXT use your edited text where you've edited, and the raw
transcript otherwise. Only JSON includes the cleaned and translated fields.

---

## The two transcript layers

Burmese has no reliable interword spacing, so raw ASR output is hard to
search, subtitle, or quote even when the audio decoding is perfect. Each
segment therefore carries two layers:

| Layer | Fields | Purpose |
|---|---|---|
| **Verbatim** | `text`, `edited_text` | What was actually said. Auditable, quotable, never rewritten by a machine. |
| **Editorial** | `cleaned_text`, `translation` | Readable and searchable. Generated on demand, safe to regenerate. |

Keeping them separate means you can re-run cleanup as often as you like
without ever risking the record of what the recogniser heard, or losing a
correction you made by hand.

All segments are NFC-normalized and auto-converted from Zawgyi to Unicode
when detected (`is-zawgyi` + Rabbit). Burmese renders in Noto Sans Myanmar.

---

## Long files and chunking

Google's synchronous `recognize` accepts **10 MB or 1 minute** of audio,
whichever comes first. Longer uploads are handled automatically:

1. Normalized to 16 kHz mono FLAC.
2. Split on silence into sub-55-second chunks.
3. Transcribed in sequence, with each chunk's timestamps offset back onto
   the original timeline.

No GCS bucket is needed at any length, which is why setup involves no
storage configuration.

Two things worth knowing:

- **Normalization isn't cosmetic.** Feeding a raw 48 kHz stereo upload
  straight to the API produced measurably worse transcripts than the same
  audio downmixed first.
- **When no silence falls inside a chunk's window, the splitter hard-cuts at
  the limit.** This is the common path, not a corner case: continuous
  Burmese news speech regularly runs a full minute without a detectable
  pause.

---

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `403 Permission denied on resource project …` | Wrong project ID — usually the project *number* pasted instead of the ID. Clear `GOOGLE_PROJECT_ID` and let it come from the key file. |
| `400` mentioning the model or language | Wrong region. Chirp 2 and Burmese only overlap in `asia-southeast1` and `europe-west4`. |
| `403 SERVICE_DISABLED` | Speech-to-Text API not enabled, or still propagating. Wait a minute and retry. |
| `403 PERMISSION_DENIED` | Service account is missing `roles/speech.editor` — or was granted "Cloud Speech-to-Text Service Agent", which does not permit `recognize`. |
| "is not valid JSON — paste the whole file" | Truncated or mangled service-account JSON. Use `GOOGLE_APPLICATION_CREDENTIALS` with a file path instead of pasting. |
| "Could not read the service-account file at …" | The path in `GOOGLE_APPLICATION_CREDENTIALS` is wrong or unreadable. Must be absolute. |
| Billing errors | Billing not enabled on the project. |
| "Anthropic API key is not configured" | Clean up / Translate need `ANTHROPIC_API_KEY`. Transcription doesn't. |
| Run stuck, then shows `interrupted by server restart` | Expected. Runs live in memory, so a dev-server restart kills them; they're marked errored at startup rather than spinning forever. Start a new run. |
| Transcript ends early | Check whether the tail is silence. The recogniser returns nothing for silent audio, which is correct behaviour, not a dropped segment. |
| Settings changes in `.env` not taking effect | Restart the dev server, and remember the Settings UI overrides `.env`. |

---

## Cost

Google Speech-to-Text bills roughly **$0.016/minute (~$0.96/hour)**. A
two-minute clip costs under three cents. New accounts get free credit, and
there's a monthly free tier.

**The app shows an estimate before you spend anything** — on each row of the
job list, and under the filename on the job page. It's per *run*, so
re-transcribing the same file costs the estimate again.

| Clip length | Estimate |
|---|---|
| 30 seconds | <$0.01 |
| 10 minutes | ~$0.16 |
| 1 hour | ~$0.96 |
| 3 hours | ~$2.88 |

Two things the estimate deliberately ignores, because including them would
make it less honest rather than more accurate:

- **The free tier**, which would make every estimate read $0.00 right up
  until the month it doesn't.
- **Per-request rounding.** v2 rounds to about the second, so splitting a
  long file into chunks costs the same as sending it whole. (This would
  matter if the increment were 15 seconds, as it is for the on-prem
  product.)

### Where the rate comes from

The app resolves it in strict precedence:

1. **A rate you pinned** in Settings → Cost estimates. Always wins.
2. **Google's Cloud Billing Catalog API**, cached and refreshed at most daily.
3. **The published standard rate** ($0.016/min).

To enable the live fetch, turn on the Billing API for your project:
<https://console.cloud.google.com/apis/library/cloudbilling.googleapis.com>

Then hit **Fetch latest prices** in Settings. Your existing service account
can read the catalog — no extra IAM role needed.

### Why there's a manual override

Because auto-matching a SKU is genuinely unreliable, and the app tells you
which one it used rather than hiding it. The Speech-to-Text service publishes
these, among others:

| SKU | Rate |
|---|---|
| Dynamic Batch Recognition (Logged) | $0.00225/min |
| Dynamic Batch Recognition | $0.003/min |
| Recognition (Logged) | $0.012/min |
| **Recognition** ← default guess | **$0.016/min** |
| Audio Length Premium | $0.036/min |
| Medical Dictation | $0.078/min |

That's a 35× spread. The default picks plain **Recognition**, deliberately
avoiding the cheaper *(Logged)* variants — those require opting into data
logging, so defaulting to one would understate your bill. If your account
bills differently, pin the right SKU or the rate itself in Settings.

Both are also settable from `.env`:

```bash
GOOGLE_USD_PER_MINUTE=0.004     # pin a rate outright
GOOGLE_PRICE_SKU_ID=...         # or pin which SKU to price against
```

The Clean up and Translate passes bill against your Anthropic account
instead, in proportion to transcript length rather than audio length. They
aren't included in the estimate.

---

## Security

API keys and the service-account JSON are stored **in plaintext** in
`./data/app.db` (gitignored, on local disk). That's a deliberate tradeoff
for a single-user app running only on your own machine — **do not deploy
this anywhere public as-is.**

Gitignored by default: `.env*` (except `.env.example`), `/keys/`, `/data/`,
`*service-account*.json`, `*-credentials.json`.

---

## Roadmap

- `batchRecognize` + GCS staging as an alternative to chunking for very long
  recordings.
- Speaker diarization. Chirp 2 doesn't support it, and Chirp 3 doesn't list
  Burmese for it either, so this needs a separate model or service.

Adding a provider is one file implementing `TranscriptionProvider`
(`lib/providers/types.ts`) plus a registry entry (`lib/providers/index.ts`).

---

## Implementation notes

- Next.js 16 (App Router) + TypeScript + Tailwind; all API work happens in
  Node route handlers.
- SQLite via `better-sqlite3` at `./data/app.db`; uploads under
  `./data/uploads/`, transient chunks under `./data/chunks/<runId>/`.
- Transcription runs execute in an in-process queue (concurrency 1) with
  retry/backoff on 429/5xx; progress streams to the UI over SSE per chunk.
  Runs left mid-flight by a server restart are marked errored at startup.
- Google access tokens are minted from the service-account JSON and cached
  for 45 minutes, so a 40-chunk file doesn't pay 40 token exchanges.
- Chunk cuts re-encode rather than stream-copy. `-c copy` trims FLAC audio
  data correctly but leaves the original duration in the STREAMINFO header,
  so every chunk would advertise the full file's length and be rejected
  against the 60-second sync limit.
- Post-processing batches are keyed by segment index rather than array
  order, so a short or reordered model response can't shift text onto the
  wrong timestamps.
- Google's `myanmar-tools` npm package ships unbuilt source (its published
  `index.js` requires a `build_node/` directory absent from the tarball), so
  Zawgyi detection uses `is-zawgyi` instead.
