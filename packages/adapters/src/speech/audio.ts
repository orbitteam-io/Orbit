import type { SpeechFileInput } from "./kinds";

/** Content types of the recordings people send, and their file extensions. */
const EXTENSION_OF_TYPE = new Map<string, string>([
  ["audio/ogg", "ogg"],
  ["audio/mpeg", "mp3"],
  ["audio/mp4", "m4a"],
  ["audio/aac", "aac"],
  ["audio/wav", "wav"],
  ["audio/x-wav", "wav"],
  ["audio/webm", "webm"],
  ["audio/amr", "amr"],
]);

/** The extensions providers take a recording under: they refuse a file by its name before reading it. */
const NAMES_PROVIDERS_TAKE: ReadonlySet<string> = new Set(["ogg", "mp3", "m4a", "wav", "webm"]);

/** Characters providers refuse in a term. */
const REFUSED_IN_TERMS = /[<>{}[\]\\]/g;
const TERM_MIN = 2;
const TERM_TOO_LONG = 50;

/** The file extension of an audio content type (parameters and case ignored); null when it isn't a known one. */
export function audioExtensionOf(contentType: string): string | null {
  const bare = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  return EXTENSION_OF_TYPE.get(bare) ?? null;
}

/** The recording as a named file: providers read the type from the name, so an unusual one goes as m4a. */
export function recordingFile(input: SpeechFileInput): File {
  const known = audioExtensionOf(input.contentType);
  const extension = known !== null && NAMES_PROVIDERS_TAKE.has(known) ? known : "m4a";
  return new File([input.audio as Uint8Array<ArrayBuffer>], `voice.${extension}`, { type: input.contentType });
}

/** Up to `max` distinct terms of at most `words` words, without the characters providers refuse. */
export function cleanTerms(terms: string[], max: number, words: number): string[] {
  const kept: string[] = [];
  const keys = new Set<string>();
  for (const raw of terms) {
    const term = raw.replace(REFUSED_IN_TERMS, " ").replace(/\s+/g, " ").trim();
    if (term.length < TERM_MIN || term.length >= TERM_TOO_LONG) continue;
    if (term.split(" ").length > words) continue;
    const key = term.toLowerCase();
    if (keys.has(key)) continue;
    keys.add(key);
    kept.push(term);
    if (kept.length === max) break;
  }
  return kept;
}

/** A second of silence in WAV (16 kHz, mono, 16-bit): what a key is tried with before it is kept. */
export function silentWav(): Uint8Array {
  const sampleRate = 16_000;
  const bytesPerSample = 2;
  const dataBytes = sampleRate * bytesPerSample;
  const wav = new Uint8Array(44 + dataBytes);
  const header = new DataView(wav.buffer);
  const tag = (offset: number, text: string) =>
    wav.set(
      Array.from(text, (c) => c.charCodeAt(0)),
      offset,
    );
  tag(0, "RIFF");
  header.setUint32(4, 36 + dataBytes, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  header.setUint32(16, 16, true); // the format block's size
  header.setUint16(20, 1, true); // PCM
  header.setUint16(22, 1, true); // one channel
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * bytesPerSample, true); // bytes a second
  header.setUint16(32, bytesPerSample, true); // bytes a frame
  header.setUint16(34, 8 * bytesPerSample, true); // bits a sample
  tag(36, "data");
  header.setUint32(40, dataBytes, true);
  return wav;
}
