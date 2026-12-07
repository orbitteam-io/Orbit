import type { ToolImage } from "@cyryx-orbit/providers";

/** A file past this is never read whole to be shown: a note says so. */
export const MODEL_FILE_READ_BYTES = 50_000_000;
/** The biggest PDF shown at once: its base64 fits a computer's 8 MB frame (`MAX_FRAME_BYTES`) with room to spare. */
export const MODEL_PDF_BYTES = 5_000_000;
/** The most pages a PDF shown at once may have (Anthropic's limit per request). */
export const MODEL_PDF_PAGES = 100;
/** One part of an Office file (a sheet, the document's XML) inflated, at most: also all of one an app reads (ADR 0198). */
export const OFFICE_PART_BYTES = 40_000_000;
/** A PDF's text a connection that takes no PDFs reads in its place, at most (about 12,000 tokens). */
export const MODEL_PDF_TEXT_CHARS = 50_000;

/** What an AI is given of one file. */
export interface ModelFile {
  /** What the AI reads as text (the file's own text, or what was read out of it). */
  text?: string;
  /** Pictures and PDFs shown with the result. */
  images?: ToolImage[];
  /** One sentence on what was shown, or why it can't be and the way out. */
  note: string;
  /** An audio file: its words come from the speech service (`fileForModel`). */
  audio?: true;
}

/** Where a file version's transcript is kept, beside its bytes: made once, gone with them. */
export const transcriptKey = (blobKey: string) => `${blobKey}.transcript.txt`;
