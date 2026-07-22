import { googleProvider } from "./google";
import type { ProviderId, TranscriptionProvider } from "./types";

/**
 * Provider registry. Google STT v2 is the only entry: every Whisper-family
 * provider (OpenAI, Groq, local faster-whisper) was tested against Burmese
 * audio and none produced Myanmar script, so they were removed rather than
 * left as misleading options.
 */
export const providers: Record<ProviderId, TranscriptionProvider> = {
  google: googleProvider,
};

export function getProvider(id: string): TranscriptionProvider | undefined {
  return providers[id as ProviderId];
}

export function listProviders(): Array<{
  id: ProviderId;
  label: string;
  model: string;
  configured: boolean;
}> {
  return Object.values(providers).map((p) => ({
    id: p.id,
    label: p.label,
    model: p.model,
    configured: p.isConfigured(),
  }));
}
