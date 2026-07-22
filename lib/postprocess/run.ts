import Anthropic from "@anthropic-ai/sdk";
import { getDb, type SegmentRow } from "../db";
import { getSetting } from "../settings";

/**
 * Shared plumbing for the Claude passes that populate the editorial layer.
 *
 * Both passes send segments in batches and require a strict JSON response
 * keyed by segment `idx`. Keying by index rather than relying on array order
 * is what guarantees segment boundaries survive — the timestamps in `segments`
 * are the spine the audio player and every export format hang off, so a pass
 * that merged or dropped a segment would silently desync the transcript.
 */

const MODEL = "claude-opus-4-8";
const BATCH_SIZE = 20;

/** Structured-outputs schema: an object per input segment, echoing its idx. */
const RESULT_SCHEMA = {
  type: "object",
  properties: {
    segments: {
      type: "array",
      items: {
        type: "object",
        properties: {
          idx: { type: "integer" },
          text: { type: "string" },
        },
        required: ["idx", "text"],
        additionalProperties: false,
      },
    },
  },
  required: ["segments"],
  additionalProperties: false,
} as const;

interface BatchResult {
  segments: Array<{ idx: number; text: string }>;
}

function client(): Anthropic {
  const apiKey = getSetting("anthropic_api_key");
  if (!apiKey) {
    throw new Error("Anthropic API key is not configured (see Settings)");
  }
  return new Anthropic({ apiKey });
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Run `systemPrompt` over every segment of a run and write the results into
 * `column`. Returns the number of segments updated.
 */
export async function runPass(
  runId: string,
  column: "cleaned_text" | "translation",
  systemPrompt: string
): Promise<number> {
  const db = getDb();
  const segments = db
    .prepare("SELECT * FROM segments WHERE run_id = ? ORDER BY idx")
    .all(runId) as SegmentRow[];

  if (segments.length === 0) return 0;

  const anthropic = client();
  // Manual edits are the human's intent — prefer them over the raw transcript.
  const source = segments.map((s) => ({ idx: s.idx, text: s.edited_text ?? s.text }));

  const update = db.prepare(`UPDATE segments SET ${column} = ? WHERE run_id = ? AND idx = ?`);
  let updated = 0;

  for (const batch of chunk(source, BATCH_SIZE)) {
    const response = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 16000,
      system: systemPrompt,
      output_config: { format: { type: "json_schema", schema: RESULT_SCHEMA } },
      messages: [
        {
          role: "user",
          content: JSON.stringify({ segments: batch }),
        },
      ],
    });

    if (response.stop_reason === "refusal") {
      throw new Error("Claude declined to process this batch");
    }

    const block = response.content.find((b) => b.type === "text");
    if (!block || block.type !== "text") {
      throw new Error("Claude returned no text content");
    }

    let parsed: BatchResult;
    try {
      parsed = JSON.parse(block.text) as BatchResult;
    } catch {
      throw new Error("Claude returned malformed JSON");
    }

    // Match on idx, not position — a batch that came back short or reordered
    // then updates only what it actually covered instead of shifting text onto
    // the wrong timestamps.
    const byIdx = new Map(batch.map((s) => [s.idx, true]));
    db.transaction(() => {
      for (const result of parsed.segments ?? []) {
        if (!byIdx.has(result.idx) || typeof result.text !== "string") continue;
        update.run(result.text.trim(), runId, result.idx);
        updated++;
      }
    })();
  }

  return updated;
}
