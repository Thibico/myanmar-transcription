import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { DATA_DIR } from "../db";
import { probeAudio } from "./probe";

const execFileP = promisify(execFile);

export interface AudioChunk {
  path: string;
  /** Absolute start in the original file; providers add this to every timestamp. */
  offsetSec: number;
  durationSec: number;
}

export const CHUNKS_DIR = path.join(DATA_DIR, "chunks");

/**
 * Normalizing to 16 kHz mono is not cosmetic: feeding a provider the raw 48 kHz
 * stereo upload produced measurably worse transcripts than the same audio
 * downmixed first. FLAC keeps it lossless while shrinking the payload, which
 * matters against Google's 10 MB per-request cap.
 */
async function normalize(input: string, outPath: string): Promise<void> {
  await execFileP("ffmpeg", [
    "-y", "-v", "error",
    "-i", input,
    "-ac", "1",
    "-ar", "16000",
    "-c:a", "flac",
    outPath,
  ]);
}

/**
 * Silence boundaries are preferred split points — cutting mid-word costs
 * accuracy at both edges of the seam.
 */
async function detectSilences(filePath: string): Promise<number[]> {
  try {
    // silencedetect reports on stderr and the null muxer produces no output file.
    const { stderr } = await execFileP("ffmpeg", [
      "-v", "info",
      "-i", filePath,
      "-af", "silencedetect=n=-35dB:d=0.5",
      "-f", "null", "-",
    ], { maxBuffer: 10 * 1024 * 1024 });

    const points: number[] = [];
    for (const match of stderr.matchAll(/silence_(?:start|end):\s*([0-9.]+)/g)) {
      const value = parseFloat(match[1]);
      if (Number.isFinite(value)) points.push(value);
    }
    return points.sort((a, b) => a - b);
  } catch {
    return []; // fall back to hard cuts
  }
}

/**
 * Re-encodes rather than `-c copy`. Stream-copying a FLAC does trim the audio
 * data, but leaves the original duration in the STREAMINFO header — so every
 * chunk still advertises the full file's length. Google validates uploads
 * against a 60s sync limit and would reject chunks that are actually in range.
 * Re-encoding 16kHz mono FLAC is cheap and comes out the same size.
 */
async function cut(input: string, outPath: string, start: number, end: number): Promise<void> {
  await execFileP("ffmpeg", [
    "-y", "-v", "error",
    "-i", input,
    "-ss", String(start),
    "-to", String(end),
    "-c:a", "flac",
    outPath,
  ]);
}

/**
 * Choose split points no longer than maxSeconds apart, snapping to the nearest
 * silence when one falls in a usable window. Burmese speech can run a long way
 * without a clear pause, so a hard cut at the limit is the required fallback —
 * an oversized chunk would simply be rejected by the provider.
 */
function planBoundaries(duration: number, silences: number[], maxSeconds: number): number[] {
  const boundaries: number[] = [0];
  let cursor = 0;

  while (duration - cursor > maxSeconds) {
    const target = cursor + maxSeconds;
    // Only consider silences in the back half of the window, so chunks stay
    // reasonably full rather than splitting a few seconds in.
    const earliest = cursor + maxSeconds * 0.5;
    const candidates = silences.filter((s) => s > earliest && s <= target);
    const next = candidates.length ? candidates[candidates.length - 1] : target;
    boundaries.push(next);
    cursor = next;
  }

  boundaries.push(duration);
  return boundaries;
}

/**
 * Normalize, then split if the result exceeds the provider's per-request caps.
 * Returns chunks in playback order with absolute offsets.
 */
export async function prepareChunks(
  sourcePath: string,
  runId: string,
  limits: { maxBytes: number; maxSeconds: number }
): Promise<AudioChunk[]> {
  const workDir = path.join(CHUNKS_DIR, runId);
  fs.mkdirSync(workDir, { recursive: true });

  const normalized = path.join(workDir, "normalized.flac");
  await normalize(sourcePath, normalized);

  const { durationSec } = await probeAudio(normalized);
  const duration = durationSec ?? 0;
  const bytes = fs.statSync(normalized).size;

  const withinLimits = bytes <= limits.maxBytes && (duration === 0 || duration <= limits.maxSeconds);
  if (withinLimits) {
    return [{ path: normalized, offsetSec: 0, durationSec: duration }];
  }

  if (duration === 0) {
    throw new Error("Could not determine audio duration, so the file cannot be split for upload");
  }

  // Size can bind before duration (a dense 55s chunk may still exceed 10MB), so
  // derive a duration budget from the measured bitrate and take the tighter one.
  const bytesPerSec = bytes / duration;
  const byteBoundSeconds = Math.max(5, Math.floor((limits.maxBytes * 0.9) / bytesPerSec));
  const maxSeconds = Math.min(limits.maxSeconds, byteBoundSeconds);

  const silences = await detectSilences(normalized);
  const boundaries = planBoundaries(duration, silences, maxSeconds);

  const chunks: AudioChunk[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    if (end - start < 0.1) continue;
    const chunkPath = path.join(workDir, `chunk-${String(i).padStart(3, "0")}.flac`);
    await cut(normalized, chunkPath, start, end);
    chunks.push({ path: chunkPath, offsetSec: start, durationSec: end - start });
  }

  fs.rmSync(normalized, { force: true });
  return chunks;
}

/** Remove a run's working directory once its transcript is stored. */
export function cleanupChunks(runId: string): void {
  fs.rmSync(path.join(CHUNKS_DIR, runId), { recursive: true, force: true });
}
