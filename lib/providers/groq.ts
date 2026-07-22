import { getSetting } from "../settings";
import { transcribeOpenAiCompat } from "./openai-compat";
import type { TranscriptionProvider } from "./types";

export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";

export const groqProvider: TranscriptionProvider = {
  id: "groq",
  label: "Groq Whisper",
  model: "whisper-large-v3",
  maxChunkBytes: 25 * 1024 * 1024,
  maxChunkSeconds: 600,
  isConfigured: () => Boolean(getSetting("groq_api_key")),
  async transcribeChunk(filePath, opts) {
    const apiKey = getSetting("groq_api_key");
    if (!apiKey) throw new Error("Groq API key is not configured (see Settings)");
    return transcribeOpenAiCompat({
      baseUrl: GROQ_BASE_URL,
      apiKey,
      model: this.model,
      filePath,
      opts,
    });
  },
};
