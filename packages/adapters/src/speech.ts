/**
 * Speech to text behind one interface (ADR 0100): a provider is a small adapter that turns a stored recording into
 * words, so swapping one or chaining several touches nothing else. `file` works on the finished recording; an engine
 * for live audio would add its own method next to it.
 *
 * The pieces live in `./speech/*`: what every engine shares, the race between engines, the recording and its terms,
 * the providers' answers, the hosted providers, the OpenAI format, and the choice of one.
 */
export { audioExtensionOf, cleanTerms, silentWav } from "./speech/audio";
export { createSpeechEngine } from "./speech/engines";
export { firstWords } from "./speech/first-words";
export {
  SPEECH_PROVIDERS,
  type SpeechCredentials,
  type SpeechEngine,
  SpeechError,
  type SpeechFetch,
  type SpeechFileInput,
  type SpeechProviderId,
} from "./speech/kinds";
