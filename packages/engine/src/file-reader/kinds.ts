import { formatBytes } from "../format";

/** A file's extension, lowercase, or "" when its name has none. */
export const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";

const AUDIO = new Set(["mp3", "m4a", "ogg", "oga", "opus", "wav", "aac", "flac", "weba"]);
const VIDEO = new Set(["mp4", "mov", "webm", "mkv", "avi", "m4v", "wmv", "3gp"]);
/** Pictures no AI opens. */
export const OTHER_PICTURES = new Set([
  "heic",
  "heif",
  "bmp",
  "tif",
  "tiff",
  "avif",
  "ico",
  "raw",
  "cr2",
  "nef",
  "psd",
]);
/** Older Office formats, each with the one that replaced it. */
export const OLD_OFFICE = new Map([
  ["doc", "docx"],
  ["xls", "xlsx"],
  ["ppt", "pptx"],
]);

/** By its declared type or its name. */
export const isAudioFile = (name: string, contentType: string) =>
  contentType.startsWith("audio/") || AUDIO.has(extensionOf(name));
/** `.ts` comes declared as `video/mp2t` and is code, not video. */
export const isVideoFile = (name: string, contentType: string) =>
  (contentType.startsWith("video/") && contentType !== "video/mp2t") || VIDEO.has(extensionOf(name));

/** "PK" and a local header or an empty archive's end. */
export const isZip = (bytes: Uint8Array) =>
  bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05);
/** "%PDF". */
export const isPdf = (bytes: Uint8Array) =>
  bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;

/** The way out every note on a file that can't be shown ends with. */
export const WITH_COMPUTER = "With a computer, import_file copies it there to open with your own tools.";

/** What the AI is told of a file past `MODEL_FILE_READ_BYTES`, read by its name and type alone. */
export function tooBigToReadNote(name: string, contentType: string, size: number) {
  const ext = extensionOf(name);
  return `It is a file of ${formatBytes(size)} (${ext ? `.${ext}, ` : ""}${contentType}), too big to open here. Tell the person exactly that. ${WITH_COMPUTER}`;
}
