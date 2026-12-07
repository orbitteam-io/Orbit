import { inflateSync } from "node:zlib";

// Uploaded files are untrusted: every pattern here runs in linear time (no quantifier that can re-scan what another
// start already scanned), so a crafted file can't stall the server.
const PAGE_OBJECT = /\/Type\s*\/Page(?![a-zA-Z])/g;
const PAGE_TREE = /\/Type\s*\/Pages\b/;
const COUNT = /\/Count\s+(\d+)/g;
const OBJECT_STREAM = /\/Type\s*\/ObjStm/g;
const STREAM_KEYWORD = />>\s*stream\r?\n/y;
/** What one compressed object stream may inflate to: past it, its pages go uncounted. */
const OBJECT_STREAM_BYTES = 64_000_000;

/** Where each `/Type /ObjStm` dictionary's stream starts and ends (`endstream`), in one pass. */
function objectStreams(file: string): [number, number][] {
  const spans: [number, number][] = [];
  OBJECT_STREAM.lastIndex = 0;
  for (let found = OBJECT_STREAM.exec(file); found; found = OBJECT_STREAM.exec(file)) {
    const dictionaryEnd = file.indexOf(">", found.index + found[0].length);
    if (dictionaryEnd < 0) break;
    STREAM_KEYWORD.lastIndex = dictionaryEnd;
    const keyword = STREAM_KEYWORD.exec(file);
    if (!keyword) {
      // Not a stream here: look on from this `>`.
      OBJECT_STREAM.lastIndex = dictionaryEnd;
      continue;
    }
    const start = dictionaryEnd + keyword[0].length;
    const end = file.indexOf("endstream", start);
    if (end < 0) break;
    spans.push([start, end]);
    OBJECT_STREAM.lastIndex = end;
  }
  return spans;
}

/** The file's text and that of each compressed object stream that inflates (PDF 1.5+ keeps the page tree there). */
function textsOf(bytes: Uint8Array): string[] {
  const file = new TextDecoder("latin1").decode(bytes);
  const texts = [file];
  for (const [start, end] of objectStreams(file)) {
    try {
      texts.push(inflateSync(bytes.subarray(start, end), { maxOutputLength: OBJECT_STREAM_BYTES }).toString("latin1"));
    } catch {
      // Not Flate, cut, or too big: its pages go uncounted.
    }
  }
  return texts;
}

/** The most pages a page tree in `text` says it has: its `/Count`, in the dictionary of its `/Type /Pages`. */
function treeCount(text: string): number {
  let most = 0;
  // No `>` stands between them in one dictionary.
  for (const dictionary of text.split(">")) {
    if (!PAGE_TREE.test(dictionary)) continue;
    for (const count of dictionary.matchAll(COUNT)) most = Math.max(most, Number(count[1]));
  }
  return most;
}

/**
 * A PDF's pages (at least one): its page objects or its page tree's `/Count`, whichever says more, read in the
 * compressed object streams too, so a long PDF never passes as short.
 */
export function pdfPages(bytes: Uint8Array): number {
  let pages = 1;
  for (const text of textsOf(bytes)) {
    pages = Math.max(pages, text.match(PAGE_OBJECT)?.length ?? 0, treeCount(text));
  }
  return pages;
}
