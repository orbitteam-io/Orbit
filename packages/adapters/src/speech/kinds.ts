/** What every speech engine shares (ADR 0100): the recording handed in, the engine's face and its errors. */

export const SPEECH_PROVIDERS = ["assemblyai", "elevenlabs", "soniox", "groq", "openai", "local", "deepinfra"] as const;
export type SpeechProviderId = (typeof SPEECH_PROVIDERS)[number];

export type SpeechFetch = typeof fetch;

export interface SpeechFileInput {
  audio: Uint8Array;
  contentType: string;
  /**
   * The app's language (`pt`, `en`), not always the one spoken: only an engine that takes it as a hint gets it
   * (Soniox). The others detect the spoken language from the audio, and would take this as an order (Whisper does).
   */
  language: string | null;
  /** Names that must come out right: agents, people, channels. */
  terms: string[];
  /** The workspace it comes from: only a server of one's own is told, to route or count by it. */
  orgId?: string;
  /** How long the recording is: a server of the OpenAI format gets a time limit from it. */
  durationMs?: number;
}

export interface SpeechEngine {
  /** Provider id (`SPEECH_PROVIDERS`). */
  readonly id: SpeechProviderId;
  readonly model: string;
  /** What an hour of audio costs, in nano-USD. Zero on one's own server. */
  readonly nanoUsdPerHour: number;
  /** Seconds a provider bills at least, per request. */
  readonly minBilledSeconds: number;
  file(input: SpeechFileInput): Promise<{ text: string }>;
  /**
   * Tells a server of one's own that someone started recording in `orgId`, so its model loads while they speak. Only
   * where asked for (`warm`); never throws.
   */
  warm?(orgId: string): void;
}

export interface SpeechCredentials {
  /** Optional only for `local`, whose server may take none. */
  apiKey?: string;
  /** `local`: the address of a server speaking the OpenAI format, like the speech profile's `http://speech:8000/v1`. */
  baseUrl?: string;
  /** `local`: the model that server loads. */
  model?: string;
  /** `local`: whether the server is told when someone starts recording (`POST <baseUrl>/warm`). */
  warm?: boolean;
}

/** How an engine reaches its provider. */
export interface SpeechOptions {
  fetch?: SpeechFetch;
  /** Tests skip the wait between polls. */
  sleep?: (ms: number) => Promise<void>;
  /** How long a provider that works in the background may take. */
  timeoutMs?: number;
}

/** `auth`: the key was refused, and retrying can't help. `busy`: try again or use the next engine. */
export class SpeechError extends Error {
  readonly reason: "auth" | "busy" | "refused";
  constructor(reason: "auth" | "busy" | "refused", message: string) {
    super(message);
    this.name = "SpeechError";
    this.reason = reason;
  }
}

/** Prices are kept in nano-USD: one dollar. */
export const NANO_USD = 1e9;

/** The longest a provider working in the background may take, unless the caller says otherwise. */
export const BACKGROUND_LIMIT_MS = 5 * 60_000;
