import { failureOf } from "./answers";
import { cleanTerms, recordingFile } from "./audio";
import {
  BACKGROUND_LIMIT_MS,
  type SpeechEngine,
  SpeechError,
  type SpeechOptions,
  type SpeechProviderId,
} from "./kinds";

/** Whisper's prompt holds about 224 tokens: this many names fit. */
const PROMPT_TERMS = 40;
/** A server that takes longer than this plus twice the recording is stuck, and the next engine tries. */
const ANSWER_BASE_MS = 30_000;
const WARM_WAIT_MS = 3000;

export interface OpenAiFormatServer {
  id: SpeechProviderId;
  /** How errors name it. */
  label: string;
  baseUrl: string;
  apiKey?: string;
  model: string;
  nanoUsdPerHour: number;
  minBilledSeconds: number;
  /** A server of one's own: told the workspace (`X-Orbit-Org`), never a provider. */
  ownServer?: boolean;
  /** Told when someone starts recording, so its model loads meanwhile. */
  warm?: boolean;
}

/**
 * A server of the OpenAI format (`/audio/transcriptions`): OpenAI itself, Groq, DeepInfra, and a server of one's own
 * (Speaches, a local Whisper or Parakeet).
 */
export function openAiFormatEngine(server: OpenAiFormatServer, options: SpeechOptions): SpeechEngine {
  const send = options.fetch ?? fetch;
  const root = server.baseUrl.replace(/\/+$/, "");
  const headersFor = (orgId: string | undefined) => {
    const headers: Record<string, string> = {};
    if (server.apiKey) headers.authorization = `Bearer ${server.apiKey}`;
    if (server.ownServer && orgId) headers["x-orbit-org"] = orgId;
    return headers;
  };
  const engine: SpeechEngine = {
    id: server.id,
    model: server.model,
    nanoUsdPerHour: server.nanoUsdPerHour,
    minBilledSeconds: server.minBilledSeconds,
    async file(input) {
      const form = new FormData();
      form.set("model", server.model);
      form.set("file", recordingFile(input));
      form.set("response_format", "json");
      const names = cleanTerms(input.terms, PROMPT_TERMS, 6);
      if (names.length > 0) form.set("prompt", names.join(", "));
      const waitMs = options.timeoutMs ?? ANSWER_BASE_MS + 2 * (input.durationMs ?? BACKGROUND_LIMIT_MS);
      let res: Response;
      try {
        res = await send(`${root}/audio/transcriptions`, {
          method: "POST",
          headers: headersFor(input.orgId),
          body: form,
          signal: AbortSignal.timeout(waitMs),
        });
      } catch (error) {
        if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
        throw new SpeechError("busy", `${server.label} gave no answer within ${Math.round(waitMs / 1000)} s`);
      }
      if (!res.ok) throw await failureOf(res, server.label);
      const answer = (await res.json()) as { text?: string };
      return { text: answer.text ?? "" };
    },
  };
  if (server.warm) {
    engine.warm = (orgId: string) => {
      send(`${root}/warm`, {
        method: "POST",
        headers: headersFor(orgId),
        signal: AbortSignal.timeout(WARM_WAIT_MS),
      }).catch(() => {});
    };
  }
  return engine;
}
