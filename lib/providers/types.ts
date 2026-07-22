export interface ProviderSegment {
  /** Absolute position in the full audio timeline (offset already applied). */
  startSec: number;
  endSec: number;
  text: string;
}

export interface TranscribeOpts {
  /** BCP-47-ish language hint; Whisper-family providers use ISO-639-1 "my". */
  languageCode: string;
  /** Where this chunk starts in the full file; implementations add it to every timestamp. */
  offsetSec: number;
}

export type ProviderId = "openai" | "groq" | "google";

export interface TranscriptionProvider {
  id: ProviderId;
  label: string;
  model: string;
  /** Hard per-request upload cap; files above this need chunking (deferred). */
  maxChunkBytes: number;
  /** Hard per-request duration cap (e.g. 60s for Google inline recognize). */
  maxChunkSeconds: number;
  isConfigured(): boolean;
  transcribeChunk(filePath: string, opts: TranscribeOpts): Promise<ProviderSegment[]>;
}
