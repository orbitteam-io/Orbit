import { PDFDocument } from "pdf-lib";
import { formatBytes } from "../format";
import { untrustedBlock } from "../untrusted";
import { isPdf } from "./kinds";
import { MODEL_PDF_BYTES, MODEL_PDF_PAGES, MODEL_PDF_TEXT_CHARS, type ModelFile } from "./limits";
import { pdfPages } from "./pdf-pages";
import { pdfText } from "./pdf-text";
import { readForModel } from "./read";

/** Pages `from` to `to` of a PDF, counted from 1, both included. */
export interface PageRange {
  from: number;
  to: number;
}

/** `"12"` or `"12-40"` (a dash or an en dash) as a range, or null when it is neither. */
export function parsePageRange(text: string): PageRange | null {
  const found = /^\s*(\d{1,6})\s*(?:[-–]\s*(\d{1,6})\s*)?$/.exec(text);
  if (!found) return null;
  const from = Number(found[1]);
  const to = found[2] === undefined ? from : Number(found[2]);
  return from >= 1 && to >= from ? { from, to } : null;
}

/** How to ask a reader for a big PDF's pages, as the tool that read it says it (`openForModel`'s `pagesBy`). */
export interface OpenOptions {
  /** Only these pages of a PDF, cut out of it as a PDF of their own. */
  pages?: PageRange;
  /** How the AI asks for pages, as a phrase ("read_artifact with pages"): without it, a big PDF's note offers none. */
  pagesBy?: string;
}

type FileBytes = { name: string; contentType: string; bytes: Uint8Array };

const pagesWord = (count: number) => (count === 1 ? "page" : "pages");

/** The share of what an AI is shown at once a part is cut to, so the PDF around the pages fits too. */
const PART_SHARE = 0.9;

/** How to go through a big PDF in parts: about as many pages a time as fit, from its size per page. */
function partsHint(pagesBy: string, bytes: number, pages: number) {
  const perPage = bytes / Math.max(1, pages);
  const step = Math.max(1, Math.min(MODEL_PDF_PAGES, Math.floor((MODEL_PDF_BYTES * PART_SHARE) / perPage)));
  return `Its pages as they are (pictures, tables, charts, scanned pages) go through in parts: ${pagesBy}, about ${step} ${pagesWord(step)} at a time (as "1-${step}", then "${step + 1}-${2 * step}"), and so on to the end.`;
}

/**
 * `readForModel` with a PDF's own text read out of it: beside a PDF shown as itself, for the connections that take no
 * PDFs (`ToolImage.text`), and in place of one too big to show, for every AI. With `pages`, only those pages, cut out
 * of the PDF on the server, so a PDF of any size the Drive holds is seen whole, part by part.
 */
export async function openForModel(file: FileBytes, options: OpenOptions = {}): Promise<ModelFile> {
  if (options.pages && isPdf(file.bytes)) return pdfPart(file, options.pages, options.pagesBy);
  const read = readForModel(file);
  if (!isPdf(file.bytes)) return read;
  const size = file.bytes.byteLength;
  const { text, pages, read: pagesRead } = await pdfText(file.bytes);
  const hint =
    options.pagesBy && !read.images ? ` ${partsHint(options.pagesBy, size, pages || pdfPages(file.bytes))}` : "";
  if (!text) {
    if (!hint) return read;
    return {
      note: `It is a PDF of ${formatBytes(size)} and ${pages || pdfPages(file.bytes)} pages, past the ${formatBytes(MODEL_PDF_BYTES)} and ${MODEL_PDF_PAGES} pages an AI is shown at once, and no text could be read out of it (likely scanned pages).${hint}`,
    };
  }
  const unread = pagesRead < pages ? ` Only its first ${pagesRead} of ${pages} pages were read.` : "";
  const shown = read.images?.[0];
  if (shown) {
    const withUnread = unread ? `${text}\n[${unread.trim()}]` : text;
    return {
      ...read,
      images: [{ ...shown, text: untrustedBlock(`file ${file.name}`, withUnread, MODEL_PDF_TEXT_CHARS) }],
    };
  }
  const textInstead = hint
    ? `It is a PDF of ${formatBytes(size)} and ${pages} pages, more than is shown at once, so its text, read out of it, follows, without its pictures, scanned pages or layout.${unread}${hint}`
    : `It is a PDF of ${formatBytes(size)} and ${pages} pages, past the ${formatBytes(MODEL_PDF_BYTES)} and ${MODEL_PDF_PAGES} pages an AI is shown at once, so its pages aren't shown to you: its text, read out of it, follows, without its pictures, scanned pages or layout.${unread} If the answer hangs on those, tell the person exactly that: the pages that matter as a smaller PDF would go through.`;
  return { text, note: textInstead };
}

/** A PDF opened to cut pages out of it, or null when it can't be (damaged, or locked with a password). */
async function openToCut(bytes: Uint8Array): Promise<PDFDocument | null> {
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
    // A PDF with no page tree loads, then fails on its first page: read it here, inside the try.
    return doc.isEncrypted || doc.getPageCount() < 1 ? null : doc;
  } catch {
    return null;
  }
}

/** Pages `from` to `to` (counted from 1) as a PDF of their own: only the objects they reach are copied. */
async function cutPages(source: PDFDocument, from: number, to: number): Promise<Uint8Array> {
  const part = await PDFDocument.create({ updateMetadata: false });
  const indices = Array.from({ length: to - from + 1 }, (_, k) => from - 1 + k);
  for (const page of await part.copyPages(source, indices)) part.addPage(page);
  return part.save({ useObjectStreams: true });
}

/**
 * Some pages of a PDF shown as themselves: cut out on the server, as many of those asked for as fit what an AI is shown
 * at once, with where to go on. A single page past it goes as its text.
 */
async function pdfPart(file: FileBytes, asked: PageRange, pagesBy = "ask for pages"): Promise<ModelFile> {
  const doc = await openToCut(file.bytes);
  if (!doc) {
    return {
      ...(await openForModel(file)),
      note: "Its pages can't be cut out of it (it is locked with a password, or damaged), so it is read as one file.",
    };
  }
  const total = doc.getPageCount();
  if (asked.from > total) return { note: `It has ${total} ${pagesWord(total)}: there is no page ${asked.from}.` };
  const from = asked.from;
  const wanted = Math.min(asked.to, total);
  let to = Math.min(wanted, from + MODEL_PDF_PAGES - 1);
  let part = await cutPages(doc, from, to);
  // Too big for one look: halve what goes until it fits.
  while (part.byteLength > MODEL_PDF_BYTES && to > from) {
    to = from + Math.floor((to - from) / 2);
    part = await cutPages(doc, from, to);
  }
  const next =
    to < total ? ` Next: ${pagesBy} "${to + 1}-${Math.min(total, to + 1 + (to - from))}".` : " That is the end of it.";
  if (part.byteLength > MODEL_PDF_BYTES) {
    const { text } = await pdfText(part);
    const what = text
      ? "its text, read out of it, follows"
      : "it can't be shown, and it has no text to read (a scanned picture)";
    return {
      ...(text ? { text } : {}),
      note: `Page ${from} of ${total} alone is ${formatBytes(part.byteLength)}, past the ${formatBytes(MODEL_PDF_BYTES)} an AI is shown at once, so ${what}.${next}`,
    };
  }
  const which = from === to ? `Page ${from}` : `Pages ${from}-${to}`;
  const short = to < wanted ? " Only these of the pages asked for fit in one look." : "";
  const shown = await openForModel({ name: file.name, contentType: file.contentType, bytes: part });
  const pdf = shown.images?.[0];
  return {
    ...shown,
    ...(pdf ? { images: [{ ...pdf, name: `${file.name} (${which.toLowerCase()})` }] } : {}),
    note: `${which} of the ${total} of this PDF, as they are: shown to you with this result.${short}${next}`,
  };
}
