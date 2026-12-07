import { assemblyAiEngine, elevenLabsEngine, sonioxEngine } from "./hosted";
import {
  NANO_USD,
  type SpeechCredentials,
  type SpeechEngine,
  type SpeechOptions,
  type SpeechProviderId,
} from "./kinds";
import { type OpenAiFormatServer, openAiFormatEngine } from "./openai-format";

/** The hosted providers of the OpenAI format: where they are, the model asked for and the price. */
const OPENAI_FORMAT_HOSTS: Record<"groq" | "deepinfra" | "openai", Omit<OpenAiFormatServer, "apiKey">> = {
  groq: {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "whisper-large-v3-turbo",
    nanoUsdPerHour: 0.04 * NANO_USD,
    minBilledSeconds: 10,
  },
  deepinfra: {
    id: "deepinfra",
    label: "DeepInfra",
    baseUrl: "https://api.deepinfra.com/v1/openai",
    model: "openai/whisper-large-v3-turbo",
    nanoUsdPerHour: 0.012 * NANO_USD,
    minBilledSeconds: 0,
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-transcribe",
    nanoUsdPerHour: 0.27 * NANO_USD,
    minBilledSeconds: 0,
  },
};

/** The adapter of one provider; null when what it needs is missing. */
export function createSpeechEngine(
  provider: SpeechProviderId,
  credentials: SpeechCredentials,
  options: SpeechOptions = {},
): SpeechEngine | null {
  const { apiKey, baseUrl, model } = credentials;
  if (provider === "local") {
    // One's own server: no price, perhaps no key, told the workspace and, when asked, warmed.
    if (!baseUrl) return null;
    const own: OpenAiFormatServer = {
      id: "local",
      label: "The speech server",
      baseUrl,
      apiKey,
      model: model || "whisper-1",
      nanoUsdPerHour: 0,
      minBilledSeconds: 0,
      ownServer: true,
      warm: credentials.warm === true,
    };
    return openAiFormatEngine(own, options);
  }
  if (!apiKey) return null;
  switch (provider) {
    case "assemblyai":
      return assemblyAiEngine(apiKey, options);
    case "elevenlabs":
      return elevenLabsEngine(apiKey, options);
    case "soniox":
      return sonioxEngine(apiKey, options);
    case "groq":
    case "deepinfra":
      return openAiFormatEngine({ ...OPENAI_FORMAT_HOSTS[provider], apiKey }, options);
    default:
      // OpenAI, also what an unknown id falls back to.
      return openAiFormatEngine({ ...OPENAI_FORMAT_HOSTS.openai, apiKey }, options);
  }
}
