/**
 * Any file as an AI reads it (`fileForModel`, `read_file`): the limits (`file-reader/limits.ts`), what a file is by
 * its bytes and name (`kinds.ts`), one file read (`read.ts`), Office files and archives (`office.ts`, `archive.ts`), a
 * PDF's pages counted and its text read (`pdf-pages.ts`, `pdf-text.ts`), and a PDF opened whole or in parts
 * (`open.ts`).
 */
export { isAudioFile, tooBigToReadNote } from "./file-reader/kinds";
export {
  MODEL_FILE_READ_BYTES,
  MODEL_PDF_BYTES,
  MODEL_PDF_PAGES,
  MODEL_PDF_TEXT_CHARS,
  type ModelFile,
  OFFICE_PART_BYTES,
  transcriptKey,
} from "./file-reader/limits";
export { docxText, pptxText, xlsxText } from "./file-reader/office";
export { type OpenOptions, openForModel, type PageRange, parsePageRange } from "./file-reader/open";
export { pdfPages } from "./file-reader/pdf-pages";
export { pdfText } from "./file-reader/pdf-text";
export { readForModel } from "./file-reader/read";
