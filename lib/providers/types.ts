export interface ProviderSegment {
  /** Absolute position in the full audio timeline (offset already applied). */
  startSec: number;
  endSec: number;
  text: string;
}

export interface TranscribeOpts {
  /** BCP-47 language tag; Google STT v2 uses "my-MM" for Burmese. */
  languageCode: string;
  /** Where this chunk starts in the full file; implementations add it to every timestamp. */
  offsetSec: number;
  /** Chunk length, so implementations can bound timestamps when the API omits them. */
  durationSec?: number;
}

export type ProviderId = "google";

export interface TranscriptionProvider {
  id: ProviderId;
  label: string;
  model: string;
  /** Hard per-request upload cap; longer files are chunked to fit. */
  maxChunkBytes: number;
  /** Hard per-request duration cap (Google's sync recognize is short). */
  maxChunkSeconds: number;
  isConfigured(): boolean;
  transcribeChunk(filePath: string, opts: TranscribeOpts): Promise<ProviderSegment[]>;
}
