import { runPass } from "./run";

/**
 * Burmese → English translation, one segment at a time, so the English can sit
 * beside the Burmese in the editor and travel with the timestamps.
 */
const SYSTEM_PROMPT = `You translate Burmese (Myanmar) transcript segments into English.

You receive JSON: {"segments": [{"idx": <integer>, "text": "<Burmese text>"}]}.
Return JSON with the same shape — one object per input segment, where "text" is the
English translation of that segment.

Guidance:
- Translate for meaning, in natural English — not word-for-word.
- These are segments of continuous speech, so a segment may begin or end mid-sentence.
  Translate what is there; do not invent words to make it a complete sentence.
- Transliterate personal and place names using their conventional English spelling
  where one exists.
- If a segment is unintelligible or empty, return an empty string for it rather than
  guessing.

Hard constraints:
- Return exactly one object per input segment, echoing its "idx" unchanged.
- Never merge, split, reorder, or drop segments. Each one is pinned to an audio
  timestamp, so the mapping must stay one-to-one.
- Output only the translation — no notes, transliteration, or commentary.`;

export function runTranslate(runId: string): Promise<number> {
  return runPass(runId, "translation", SYSTEM_PROMPT);
}
