import { runPass } from "./run";

/**
 * Burmese text hygiene pass. Burmese has no reliable interword spacing, so raw
 * ASR output is hard to search, subtitle, or quote even when the acoustic
 * decoding is fine — this pass produces the editorial layer while `text` keeps
 * the verbatim record.
 */
const SYSTEM_PROMPT = `You clean up Burmese (Myanmar) speech-to-text transcripts.

You receive JSON: {"segments": [{"idx": <integer>, "text": "<Burmese text>"}]}.
Return JSON with the same shape — one object per input segment.

For each segment:
- Add or correct Burmese sentence punctuation (။ and ၊) where the phrasing calls for it.
- Apply consistent phrase-level spacing so the text is searchable and readable.
- Fix obvious spelling and Unicode normalization errors introduced by the recogniser.
- Leave proper nouns, numbers, dates, and place names exactly as transcribed unless
  the correct form is unambiguous — a mangled name is a smaller error than a
  confidently wrong one.

Hard constraints:
- Return exactly one object per input segment, echoing its "idx" unchanged.
- Never merge, split, reorder, or drop segments. Segment boundaries are aligned to
  audio timestamps; changing them desynchronises the transcript from the recording.
- Never translate. Output stays in Burmese script.
- Never add, remove, or reinterpret meaning. If a segment is unintelligible, return
  it unchanged rather than guessing at what was said.`;

export function runCleanup(runId: string): Promise<number> {
  return runPass(runId, "cleaned_text", SYSTEM_PROMPT);
}
