import { z } from "zod";
import { optionalText, optionalUrl, wholeNumber } from "./kinds";

/* Chat extras: GIFs, voice messages turned into text, replies read aloud. */

/** A speech service's key for voice messages: the audio goes to that service to become text. */
const speechKey = (service: string) =>
  ({
    schema: optionalText(),
    description: `An optional ${service} key for voice messages (ADR 0100): recordings are sent to ${service} to be turned into text.`,
    section: "Chat",
    secret: true,
  }) as const;

export const chatVars = {
  GIPHY_API_KEY: {
    schema: optionalText(),
    description:
      "An optional GIPHY API key (https://developers.giphy.com). With it, people search and send GIFs in chat, and agents may add one after a light reply; each workspace can turn GIFs off and pick a rating in Settings › GIFs and stickers, where the installation's owner can also add the key on a server that isn't Orbit's own (this variable takes precedence). The server does the searching and serves every GIF itself, so browsers and the phone app never contact GIPHY and the key stays on the server. Without a key there are no GIFs, and agents' own stickers still work.",
    section: "Chat",
    secret: true,
  },
  SPEECH_ENGINES: {
    schema: optionalText(),
    description:
      "The speech engines for voice messages, in the order they are tried (ADR 0100), separated by commas, among assemblyai, elevenlabs, soniox, groq, openai, local and deepinfra. Empty: every engine with a key, in that order. With none, the microphone is hidden unless the installation's owner picks one in Settings.",
    section: "Chat",
    example: "assemblyai,groq",
  },
  ASSEMBLYAI_API_KEY: speechKey("AssemblyAI"),
  ELEVENLABS_API_KEY: speechKey("ElevenLabs"),
  SONIOX_API_KEY: speechKey("Soniox"),
  GROQ_API_KEY: speechKey("Groq"),
  OPENAI_SPEECH_API_KEY: speechKey("OpenAI"),
  DEEPINFRA_API_KEY: speechKey("DeepInfra"),
  LOCAL_SPEECH_URL: {
    schema: optionalUrl(),
    description:
      "A speech server of your own speaking the OpenAI format, for voice messages (ADR 0100): the compose file's `speech` profile (Parakeet at `http://speech:8000/v1`), Speaches or a local Whisper. Recordings never leave your hands.",
    section: "Chat",
    example: "http://speech:8000/v1",
  },
  LOCAL_SPEECH_MODEL: {
    schema: optionalText(),
    description: "The model that speech server loads; `whisper-1` when unset.",
    section: "Chat",
  },
  LOCAL_SPEECH_API_KEY: {
    schema: optionalText(),
    description: "The key that speech server expects, if any, sent as `Authorization: Bearer`.",
    section: "Chat",
    secret: true,
  },
  LOCAL_SPEECH_WARM: {
    schema: z
      .stringbool()
      .transform((on) => (on ? "on" : "off") as "on" | "off")
      .default("off"),
    description:
      "`on`: let that speech server know when someone starts recording (`POST <LOCAL_SPEECH_URL>/warm`, carrying the workspace in `X-Orbit-Org` like every request to it), so a model it loads on demand is ready by the time the recording arrives.",
    section: "Chat",
  },
  READ_ALOUD_URL: {
    schema: optionalUrl(),
    description:
      "A text-to-speech server speaking the OpenAI format (`POST /audio/speech`), for reading agents' replies aloud (ADR 0273). The compose file's `speech` profile runs Kokoro at no cost at `http://kokoro:8880/v1`, and `https://api.openai.com/v1` with a key works as well. Unset: no Listen button.",
    section: "Chat",
    example: "http://kokoro:8880/v1",
  },
  READ_ALOUD_MODEL: {
    schema: optionalText(),
    description: "The voice model on that server; `kokoro` when unset (OpenAI's is `gpt-4o-mini-tts`).",
    section: "Chat",
  },
  READ_ALOUD_API_KEY: {
    schema: optionalText(),
    description: "The key that text-to-speech server expects, if any, sent as `Authorization: Bearer`.",
    section: "Chat",
    secret: true,
  },
  VOICE_RETENTION_DAYS: {
    schema: wholeNumber(0, 90),
    description:
      "How many days a voice message's recording is kept (ADR 0100). After that the audio is deleted while the message and its words remain. 0: kept forever.",
    section: "Chat",
  },
  VOICE_LIMIT_PERSON_MINUTES_PER_DAY: {
    schema: wholeNumber(0, 60),
    description:
      "On Orbit's own servers, the minutes of voice messages one person may send in 24 hours (ADR 0100). 0: no limit. A self-hosted server never applies it.",
    section: "Chat",
  },
  VOICE_LIMIT_ORG_MINUTES_PER_MEMBER: {
    schema: wholeNumber(0, 20),
    description:
      "On Orbit's own servers, the minutes of voice messages a workspace may send in 24 hours for each member (ADR 0100). 0: no workspace limit.",
    section: "Chat",
  },
  VOICE_LIMIT_ORG_MIN_MINUTES_PER_DAY: {
    schema: wholeNumber(0, 300),
    description: "On Orbit's own servers, the floor of that workspace limit, however few members it has.",
    section: "Chat",
  },
} as const;
