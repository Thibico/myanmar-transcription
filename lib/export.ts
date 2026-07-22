import type { SegmentRow } from "./db";

export type ExportFormat = "srt" | "vtt" | "txt" | "json";

/** The text a human should read: manual edit wins, else the raw transcript. */
function displayText(s: SegmentRow): string {
  return (s.edited_text ?? s.text).trim();
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

/** 3661.5 → "01:01:01,500" (SRT) or "01:01:01.500" (VTT). */
function formatTimestamp(sec: number, msSeparator: "," | "."): string {
  const clamped = Math.max(0, sec);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}${msSeparator}${pad(ms, 3)}`;
}

export function toSrt(segments: SegmentRow[]): string {
  return segments
    .map(
      (s, i) =>
        `${i + 1}\n${formatTimestamp(s.start_sec, ",")} --> ${formatTimestamp(
          s.end_sec,
          ","
        )}\n${displayText(s)}\n`
    )
    .join("\n");
}

export function toVtt(segments: SegmentRow[]): string {
  const cues = segments
    .map(
      (s) =>
        `${formatTimestamp(s.start_sec, ".")} --> ${formatTimestamp(s.end_sec, ".")}\n${displayText(s)}\n`
    )
    .join("\n");
  return `WEBVTT\n\n${cues}`;
}

export function toTxt(segments: SegmentRow[]): string {
  return segments.map(displayText).join("\n");
}

export function toJson(segments: SegmentRow[]): string {
  return JSON.stringify(
    segments.map((s) => ({
      idx: s.idx,
      start_sec: s.start_sec,
      end_sec: s.end_sec,
      text: s.text,
      edited_text: s.edited_text,
      cleaned_text: s.cleaned_text,
      translation: s.translation,
    })),
    null,
    2
  );
}

export const EXPORTERS: Record<
  ExportFormat,
  { render: (segments: SegmentRow[]) => string; mime: string; extension: string }
> = {
  srt: { render: toSrt, mime: "application/x-subrip; charset=utf-8", extension: "srt" },
  vtt: { render: toVtt, mime: "text/vtt; charset=utf-8", extension: "vtt" },
  txt: { render: toTxt, mime: "text/plain; charset=utf-8", extension: "txt" },
  json: { render: toJson, mime: "application/json; charset=utf-8", extension: "json" },
};
