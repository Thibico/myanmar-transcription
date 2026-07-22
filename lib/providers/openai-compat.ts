import fs from "node:fs";
import path from "node:path";
import type { ProviderSegment, TranscribeOpts } from "./types";

interface VerboseJsonSegment {
  start: number;
  end: number;
  text: string;
}

interface VerboseJsonResponse {
  text: string;
  segments?: VerboseJsonSegment[];
}

/**
 * Shared client for OpenAI-compatible audio transcription endpoints
 * (OpenAI itself and Groq expose the same request/response shape).
 * Uses `response_format=verbose_json`, which is what returns segment
 * timestamps.
 */
export async function transcribeOpenAiCompat(args: {
  baseUrl: string;
  apiKey: string;
  model: string;
  filePath: string;
  opts: TranscribeOpts;
}): Promise<ProviderSegment[]> {
  const { baseUrl, apiKey, model, filePath, opts } = args;

  const blob = await fs.openAsBlob(filePath);
  const form = new FormData();
  form.append("file", blob, path.basename(filePath));
  form.append("model", model);
  form.append("response_format", "verbose_json");
  form.append("language", opts.languageCode);

  const res = await fetch(`${baseUrl}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const err = new Error(
      `Transcription API ${res.status}: ${body.slice(0, 500) || res.statusText}`
    ) as Error & { status: number };
    err.status = res.status;
    throw err;
  }

  const json = (await res.json()) as VerboseJsonResponse;
  const segments = json.segments ?? [];

  // Fall back to one whole-chunk segment if the API returned text but no
  // segment list (rare, but don't lose the transcript).
  if (segments.length === 0 && json.text?.trim()) {
    return [{ startSec: opts.offsetSec, endSec: opts.offsetSec, text: json.text }];
  }

  return segments.map((s) => ({
    startSec: s.start + opts.offsetSec,
    endSec: s.end + opts.offsetSec,
    text: s.text,
  }));
}
