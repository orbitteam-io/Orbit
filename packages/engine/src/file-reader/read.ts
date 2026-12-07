import { PDF_MEDIA_TYPE } from "@cyryx-orbit/providers";
import { formatBytes, textOfBytes } from "../format";
import { MODEL_IMAGE_BYTES, sniffModelImage } from "../model-pictures";
import { archiveForModel } from "./archive";
import {
  extensionOf,
  isAudioFile,
  isPdf,
  isVideoFile,
  isZip,
  OLD_OFFICE,
  OTHER_PICTURES,
  WITH_COMPUTER,
} from "./kinds";
import { MODEL_PDF_BYTES, MODEL_PDF_PAGES, type ModelFile } from "./limits";
import { pdfPages } from "./pdf-pages";

/** Text decoded from a file of no known text type, at most (a log or code under an odd type). */
const ANY_TEXT_BYTES = 5_000_000;
/** A declared text type (`text/csv`, `application/json`, YAML, XML): decoded at any size, `read_artifact` pages it. */
const TEXT_TYPE = /^text\/|json|xml|yaml/;

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

function pictureForModel(bytes: Uint8Array, mediaType: NonNullable<ReturnType<typeof sniffModelImage>>, size: string) {
  if (bytes.byteLength <= MODEL_IMAGE_BYTES) {
    return {
      images: [{ mediaType, data: base64(bytes) }],
      note: "It is a picture: shown to you with this result.",
    };
  }
  return {
    note: `It is a picture of ${size}, past the ${formatBytes(MODEL_IMAGE_BYTES)} an AI is shown at once, so it can't be shown to you here. Tell the person exactly that: a screenshot or a smaller copy of it would go through. ${WITH_COMPUTER}`,
  };
}

function pdfForModel(name: string, bytes: Uint8Array, size: string): ModelFile {
  const pages = pdfPages(bytes);
  if (bytes.byteLength <= MODEL_PDF_BYTES && pages <= MODEL_PDF_PAGES) {
    return {
      images: [{ mediaType: PDF_MEDIA_TYPE, data: base64(bytes), pages, name }],
      note: `It is a PDF (${pages} ${pages === 1 ? "page" : "pages"}): shown to you with this result.`,
    };
  }
  return {
    note: `It is a PDF of ${size} and ${pages} pages, past the ${formatBytes(MODEL_PDF_BYTES)} and ${MODEL_PDF_PAGES} pages an AI is shown at once, so it can't be shown to you here. Tell the person exactly that: the pages that matter as a smaller PDF would go through. ${WITH_COMPUTER}`,
  };
}

/** A file that is no picture, PDF, archive or text: why it isn't shown, and the way out. */
function unshownNote(name: string, contentType: string, ext: string, size: string): string {
  if (isVideoFile(name, contentType)) {
    return `It is a video (${size}), not shown to you as it is: review_media watches it on a computer, with frames across all of it and what is said, with times. Without a computer, tell the person exactly that: its sound as an audio file, or a few screenshots of it, would go through.`;
  }
  const newer = OLD_OFFICE.get(ext);
  if (newer) {
    return `It is an older Office file (.${ext}), which can't be read here. Tell the person exactly that: the same file saved as .${newer} or PDF would go through. ${WITH_COMPUTER}`;
  }
  if (contentType.startsWith("image/") || OTHER_PICTURES.has(ext)) {
    return `It is a picture in a format AIs can't open (${ext ? `.${ext}` : contentType}). Tell the person exactly that: the same picture as PNG or JPEG (a screenshot of it works) would go through. ${WITH_COMPUTER}`;
  }
  return `It is a binary file (${ext ? `.${ext}, ` : ""}${contentType}, ${size}) that can't be shown to you as it is. Tell the person exactly that. ${WITH_COMPUTER}`;
}

/**
 * One file as an AI reads it: a picture or a PDF as itself, text and code as text, an Office file as its text, an
 * archive as its listing; an audio file is marked for the caller to transcribe. What can't be shown gets a note with
 * the exact cause and one way out, never a bare "binary". The bytes decide first, then the declared type and name.
 */
export function readForModel(file: { name: string; contentType: string; bytes: Uint8Array }): ModelFile {
  const { name, contentType, bytes } = file;
  const ext = extensionOf(name);
  const size = formatBytes(bytes.byteLength);
  const picture = sniffModelImage(bytes);
  if (picture) return pictureForModel(bytes, picture, size);
  if (isPdf(bytes)) return pdfForModel(name, bytes, size);
  if (isZip(bytes)) return archiveForModel(ext, bytes, size);
  const audio = isAudioFile(name, contentType);
  if (!audio && (bytes.byteLength <= ANY_TEXT_BYTES || TEXT_TYPE.test(contentType))) {
    const text = textOfBytes(bytes);
    if (text !== null) return { text, note: "" };
  }
  if (audio) return { audio: true, note: "" };
  return { note: unshownNote(name, contentType, ext, size) };
}
