import fs from "node:fs";
import { GoogleAuth } from "google-auth-library";
import { getSetting } from "../settings";
import type { ProviderSegment, TranscribeOpts, TranscriptionProvider } from "./types";

/**
 * Google Speech-to-Text v2 with the Chirp 2 model — the only provider here that
 * produces native Myanmar script. Every Whisper-family option tested (OpenAI,
 * Groq, local faster-whisper) returned romanized Latin text or worse.
 *
 * Region matters and is not a free choice. Chirp 2 ships in us-central1 /
 * europe-west4 / asia-southeast1; Burmese (my-MM) is offered in
 * asia-southeast1 / europe-west4 / eu. Only the overlap works, so us-central1 —
 * Google's usual default — fails here. See SETTING_DEFAULTS in lib/settings.ts.
 */

/** Sync recognize accepts 10MB or 1 minute of audio, whichever comes first. */
const SYNC_MAX_BYTES = 10 * 1024 * 1024;
const SYNC_MAX_SECONDS = 55; // margin under the 60s ceiling

interface GoogleWord {
  startOffset?: string;
  endOffset?: string;
  word?: string;
}

interface GoogleResult {
  alternatives?: Array<{ transcript?: string; words?: GoogleWord[] }>;
  resultEndOffset?: string;
}

interface RecognizeResponse {
  results?: GoogleResult[];
}

/** Google returns durations as strings like "1.500s" — not plain numbers. */
function parseOffset(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = parseFloat(value.endsWith("s") ? value.slice(0, -1) : value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Service-account JSON, resolved in order: the Settings UI, then a raw
 * GOOGLE_SA_JSON blob, then the file GOOGLE_APPLICATION_CREDENTIALS points at.
 *
 * The file path is the ergonomic option — it is GCP's own convention, and it
 * avoids collapsing a multi-line key into one escaped `.env` line, which is
 * easy to corrupt and produces a confusing "not valid JSON" error later.
 */
function resolveServiceAccountJson(): string | null {
  const stored = getSetting("google_sa_json");
  if (stored) return stored;

  const credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (credentialsPath) {
    try {
      return fs.readFileSync(credentialsPath, "utf8");
    } catch {
      // Fall through to "not configured" rather than throwing here — the
      // Settings test button reports it with context.
      return null;
    }
  }
  return null;
}

/** Service-account JSON carries its own project_id — use it when none is set. */
function projectIdFrom(saJson: string | null): string | null {
  if (!saJson) return null;
  try {
    const parsed = JSON.parse(saJson) as { project_id?: string };
    return parsed.project_id ?? null;
  } catch {
    return null;
  }
}

export function googleConfig() {
  const saJson = resolveServiceAccountJson();
  return {
    saJson,
    projectId: getSetting("google_project_id") ?? projectIdFrom(saJson),
    region: getSetting("google_region") ?? "asia-southeast1",
    model: getSetting("google_model") ?? "chirp_2",
  };
}

export function speechEndpoint(region: string, projectId: string, method: string): string {
  return (
    `https://${region}-speech.googleapis.com/v2/projects/${projectId}` +
    `/locations/${region}/recognizers/_:${method}`
  );
}

/**
 * Token cache — a long file is many chunks, and each would otherwise pay for a
 * fresh JWT exchange. Keyed by service-account content so re-pasting a
 * different key invalidates it.
 */
let tokenCache: { key: string; token: string; expiresAt: number } | null = null;

export async function getAccessToken(saJson: string): Promise<string> {
  const now = Date.now();
  if (tokenCache && tokenCache.key === saJson && tokenCache.expiresAt > now + 60_000) {
    return tokenCache.token;
  }

  let credentials: Record<string, unknown>;
  try {
    credentials = JSON.parse(saJson);
  } catch {
    throw new Error(
      "Google service-account JSON is not valid JSON — paste the whole file, including the outer braces"
    );
  }

  const auth = new GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  });
  const client = await auth.getClient();
  const { token } = await client.getAccessToken();
  if (!token) throw new Error("Google returned no access token for this service account");

  // getAccessToken() doesn't surface expiry; assume the standard 1h and renew early.
  tokenCache = { key: saJson, token, expiresAt: now + 45 * 60_000 };
  return token;
}

/** Surface Google's own error message rather than a bare status code. */
async function toError(res: Response): Promise<Error> {
  const body = await res.text().catch(() => "");
  let detail = body.slice(0, 500);
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string; status?: string } };
    if (parsed.error?.message) {
      detail = parsed.error.message;
      if (parsed.error.status === "INVALID_ARGUMENT" && /model|language/i.test(detail)) {
        detail +=
          " — check the region: Chirp 2 and Burmese only overlap in asia-southeast1 and europe-west4";
      }
    }
  } catch {
    /* keep the raw body */
  }
  const err = new Error(`Google STT ${res.status}: ${detail || res.statusText}`) as Error & {
    status: number;
  };
  err.status = res.status;
  return err;
}

export const googleProvider: TranscriptionProvider = {
  id: "google",
  label: "Google STT v2",
  get model() {
    return googleConfig().model;
  },
  maxChunkBytes: SYNC_MAX_BYTES,
  maxChunkSeconds: SYNC_MAX_SECONDS,

  isConfigured() {
    const { saJson, projectId } = googleConfig();
    return Boolean(saJson && projectId);
  },

  async transcribeChunk(filePath: string, opts: TranscribeOpts): Promise<ProviderSegment[]> {
    const { saJson, projectId, region, model } = googleConfig();
    if (!saJson || !projectId) {
      throw new Error("Google STT is not configured — add the service-account JSON and project ID in Settings");
    }

    const token = await getAccessToken(saJson);
    const content = fs.readFileSync(filePath).toString("base64");

    const res = await fetch(speechEndpoint(region, projectId, "recognize"), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        config: {
          autoDecodingConfig: {},
          languageCodes: [opts.languageCode],
          model,
          features: {
            enableWordTimeOffsets: true,
            enableAutomaticPunctuation: true,
          },
        },
        content,
      }),
    });

    if (!res.ok) throw await toError(res);

    const json = (await res.json()) as RecognizeResponse;
    const segments: ProviderSegment[] = [];

    for (const result of json.results ?? []) {
      const alt = result.alternatives?.[0];
      const text = alt?.transcript?.trim();
      if (!text) continue;

      const words = alt?.words ?? [];
      const first = parseOffset(words[0]?.startOffset);
      const last = parseOffset(words[words.length - 1]?.endOffset);
      const resultEnd = parseOffset(result.resultEndOffset);

      // Word offsets are the good path. When absent, fall back to resultEndOffset,
      // then to the chunk's own bounds, so a segment always has usable timing.
      const start = first ?? segments[segments.length - 1]?.endSec ?? 0;
      const end = last ?? resultEnd ?? opts.durationSec ?? start;

      segments.push({
        startSec: opts.offsetSec + start,
        endSec: opts.offsetSec + Math.max(end, start),
        text,
      });
    }

    return segments;
  },
};
