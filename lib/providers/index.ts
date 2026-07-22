import { groqProvider } from "./groq";
import type { ProviderId, TranscriptionProvider } from "./types";

/**
 * Provider registry. Adding a provider (OpenAI, Google STT v2, local
 * faster-whisper) means one new file implementing TranscriptionProvider
 * plus an entry here — nothing else changes.
 */
export const providers: Partial<Record<ProviderId, TranscriptionProvider>> = {
  groq: groqProvider,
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
