/**
 * Text to speech behind one interface (ADR 0273): an agent's reply read aloud. One adapter speaks the OpenAI format
 * (`POST <base>/audio/speech`), which a server of one's own answers for free (Kokoro, in the speech profile) and so do
 * paid providers. Off unless `READ_ALOUD_URL` is set.
 */

export interface ReadAloudInput {
  voiceSlot?: number;
  speaker?: string;
  text: string;
  /** The language of the words (`pt`, `en`…), which picks a voice that speaks it. */
  language: string;
}

export interface ReadAloudVoice {
  readonly model: string;
  /** Whether a voice of this server speaks the language: the apps offer the button only then. */
  speaks(language: string): boolean;
  /** Optional 24 kHz signed little-endian mono stream for a Charm. */
  streamPcm?(input: ReadAloudInput, signal: AbortSignal): Promise<ReadableStream<Uint8Array>>;
  /** MP3 bytes of the words. */
  speak(input: ReadAloudInput): Promise<Uint8Array>;
}

/** A refused or failed answer. Never carries the key. */
export class ReadAloudError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ReadAloudError";
  }
}

/**
 * Kokoro's voices by language (its v1.0 voice set, Apache-2.0): a voice per language it speaks, a woman's where it
 * has one. Languages missing here get no button on a Kokoro server.
 */
export const KOKORO_VOICES: Record<string, string> = {
  en: "af_heart",
  pt: "pf_dora",
  es: "ef_dora",
  fr: "ff_siwis",
  it: "if_sara",
  ja: "jf_alpha",
  zh: "zf_xiaobei",
  hi: "hf_alpha",
};

/** OpenAI's voices speak every language the model reads. */
const OPENAI_VOICE = "alloy";

// Only fixed, local voice names may reach the speech service. Portuguese has
// three native speakers. Kokoro can blend them for larger rooms.
const roomVoices: Record<string, string[]> = {
  en: ["af_heart", "am_michael", "af_bella", "am_echo", "af_nova", "am_onyx", "af_sarah", "am_fenrir"],
  pt: [
    "pf_dora",
    "pm_alex",
    "pm_alex+pf_dora",
    "pm_santa",
    "pf_dora+pm_santa",
    "pm_alex+pm_santa",
    "pf_dora+pm_alex+pm_santa",
    "pm_alex(0.75)+pf_dora(0.25)",
  ],
};

const alternatives: Record<string, string[]> = {
  en: "af_alloy af_aoede af_bella af_jessica af_kore af_nicole af_nova af_river af_sarah af_sky am_adam am_echo am_eric am_fenrir am_liam am_michael am_onyx am_puck am_santa bf_alice bf_emma bf_isabella bf_lily bm_daniel bm_fable bm_george bm_lewis".split(
    " ",
  ),
  pt: ["pm_alex", "pm_santa"],
  es: ["em_alex", "em_santa"],
  it: ["im_nicola"],
  ja: ["jf_gongitsune", "jf_nezumi", "jf_tebukuro", "jm_kumo"],
  zh: ["zf_xiaoni", "zf_xiaoxiao", "zf_xiaoyi", "zm_yunjian", "zm_yunxi", "zm_yunxia", "zm_yunyang"],
};
export function availableSpeakers(model: string, language: string): string[] {
  const code = baseLanguage(language);
  if (!model.toLowerCase().startsWith("kokoro")) return [OPENAI_VOICE];
  const first = KOKORO_VOICES[code];
  return first ? [first, ...(alternatives[code] ?? [])] : [];
}

/** The base language of a tag: `pt-BR` → `pt`, `zh-Hans` → `zh`. */
export const baseLanguage = (tag: string) => tag.trim().toLowerCase().split(/[-_]/)[0] ?? "";

/** Characters read at most: a long reply is read to this length (about four minutes of speech). */
export const READ_ALOUD_MAX_CHARS = 4000;

export function createReadAloudVoice(options: {
  /** The OpenAI-format base, e.g. the speech profile's `http://kokoro:8880/v1` or `https://api.openai.com/v1`. */
  baseUrl: string;
  apiKey?: string;
  /** `kokoro` (default) or a provider's model, e.g. `gpt-4o-mini-tts`. */
  model?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): ReadAloudVoice {
  const base = options.baseUrl.replace(/\/+$/, "");
  const model = options.model?.trim() || "kokoro";
  const kokoro = model.toLowerCase().startsWith("kokoro");
  const http = options.fetch ?? fetch;
  const voiceOf = (language: string) => (kokoro ? KOKORO_VOICES[baseLanguage(language)] : OPENAI_VOICE);
  async function request(
    { text, language, voiceSlot, speaker }: ReadAloudInput,
    format: "mp3" | "pcm",
    signal?: AbortSignal,
  ) {
    if (speaker !== undefined && !availableSpeakers(model, language).includes(speaker))
      throw new ReadAloudError(422, "Invalid voice");
    const voice =
      speaker ??
      (kokoro && voiceSlot !== undefined ? roomVoices[baseLanguage(language)]?.[voiceSlot] : undefined) ??
      voiceOf(language);
    if (!voice) throw new ReadAloudError(422, `no voice for ${language}`);
    const res = await http(`${base}/audio/speech`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        input: text.slice(0, READ_ALOUD_MAX_CHARS),
        voice,
        response_format: format,
        ...(format === "pcm" ? { stream: true } : {}),
        // Kokoro reads the language from its voice's first letter; giving it keeps numbers and names right.
        ...(kokoro ? { lang_code: voice[0] } : {}),
      }),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(options.timeoutMs ?? 120_000)])
        : AbortSignal.timeout(options.timeoutMs ?? 120_000),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      throw new ReadAloudError(res.status, `the voice server answered ${res.status}: ${detail}`);
    }
    return res;
  }
  return {
    model,
    speaks: (language) => Boolean(voiceOf(language)),
    async streamPcm(input, signal) {
      const res = await request(input, "pcm", signal);
      if (
        !res.body ||
        !/^(audio\/(pcm|x-pcm|L16|raw)|application\/octet-stream)(;|$)/i.test(res.headers.get("content-type") ?? "")
      )
        throw new ReadAloudError(502, "Expected PCM audio");
      return res.body;
    },
    async speak(input) {
      return new Uint8Array(await (await request(input, "mp3")).arrayBuffer());
    },
  };
}
