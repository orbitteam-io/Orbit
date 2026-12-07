/** The pages read for text, at most, and for how long: past them the rest goes unread, and the AI is told so. */
const MOST_PAGES = 500;
const MOST_MS = 20_000;

/** pdf.js, with its worker module handed over in this thread, so a bundled server needs no worker file beside it. */
async function pdfJs() {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // @ts-expect-error pdf.js ships no types for its worker module.
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  return pdfjs;
}

/**
 * A PDF's text, page by page under "## Page n", as far as the page and time limits go: "" when none can be read (a
 * scan). `pages` is how many it has, `read` how many were read.
 */
export async function pdfText(bytes: Uint8Array): Promise<{ text: string; pages: number; read: number }> {
  const pdfjs = await pdfJs();
  const task = pdfjs.getDocument({ data: bytes.slice(), disableFontFace: true, verbosity: 0 });
  const found = { text: "", pages: 0, read: 0 };
  const pageTexts: string[] = [];
  // Parsed on the server's own thread, as pdf.js does without a Worker; destroying the task ends a long read.
  const timer = setTimeout(() => void task.destroy(), MOST_MS);
  try {
    const doc = await task.promise;
    found.pages = doc.numPages;
    const last = Math.min(doc.numPages, MOST_PAGES);
    for (let n = 1; n <= last; n++) {
      const { items } = await (await doc.getPage(n)).getTextContent();
      const text = items
        .map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : ""))
        .join("")
        .trim();
      if (text) pageTexts.push(`## Page ${n}\n${text}`);
      found.read = n;
    }
  } catch {
    // Not readable as a PDF, encrypted, or past the time: what was read stays.
  } finally {
    clearTimeout(timer);
    await task.destroy().catch(() => undefined);
  }
  found.text = pageTexts.join("\n\n");
  return found;
}
