import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

export interface ProbeResult {
  durationSec: number | null;
  formatName: string | null;
}

/**
 * ffprobe the uploaded file for duration/format. Degrades gracefully when
 * ffmpeg/ffprobe is not installed — the UI falls back to the <audio>
 * element's own duration.
 */
export async function probeAudio(filePath: string): Promise<ProbeResult> {
  try {
    const { stdout } = await execFileP("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration,format_name",
      "-of",
      "json",
      filePath,
    ]);
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string; format_name?: string };
    };
    const duration = parsed.format?.duration ? parseFloat(parsed.format.duration) : NaN;
    return {
      durationSec: Number.isFinite(duration) ? duration : null,
      formatName: parsed.format?.format_name ?? null,
    };
  } catch {
    return { durationSec: null, formatName: null };
  }
}
