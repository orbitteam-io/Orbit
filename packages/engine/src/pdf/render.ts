import { brandFonts } from "../brand-fonts";
import { brandFaces, type Faces, standardFaces } from "./faces";
import { writePdf } from "./file";
import { inlineRuns, wrap } from "./lines";
import { type MarkdownBlock, parseMarkdown } from "./markdown";
import { CONTENT_WIDTH, PAGE, Pages } from "./page";

/** Body text, quotes and list items. */
const BODY = { size: 11, leading: 15.5 };
/** Code and tables. */
const SMALL = { size: 9.5, leading: 12.5 };
const TITLE = { size: 22, leading: 28 };
const HEADING_SIZES = [18, 15];
const SMALLEST_HEADING = 12.5;
const QUOTE_INDENT = 16;
const LIST_INDENT = 18;
const CODE_INSET = 8;
const CELL_PAD = 4;
/** Narrower than this, a column holds a few letters a line: a table with more columns goes on in tables below it. */
const MIN_COLUMN_WIDTH = 40;
const HEADER_GRAY = 0.93;
const CODE_GRAY = 0.95;
const CELL_LINE_GRAY = 0.75;
const RULE_GRAY = 0.7;

function drawColumns(page: Pages, rows: string[][], columns: number) {
  const columnWidth = CONTENT_WIDTH / columns;
  rows.forEach((row, r) => {
    const cells = Array.from({ length: columns }, (_, k) =>
      wrap(page.faces, inlineRuns(row[k] ?? "", r === 0 ? "F2" : "F1"), SMALL.size, columnWidth - 2 * CELL_PAD),
    );
    const height = Math.max(...cells.map((lines) => lines.length)) * SMALL.leading + 2 * CELL_PAD;
    page.ensure(height);
    const top = page.y;
    if (r === 0) page.rect(PAGE.margin, top - height, CONTENT_WIDTH, height, HEADER_GRAY, true);
    cells.forEach((lines, k) => {
      lines.forEach((line, n) => {
        const baseline = top - CELL_PAD - (n + 1) * SMALL.leading + 3;
        page.text(line, PAGE.margin + k * columnWidth + CELL_PAD, baseline, SMALL.size);
      });
    });
    page.line(PAGE.margin, top - height, PAGE.margin + CONTENT_WIDTH, top - height, CELL_LINE_GRAY);
    page.y = top - height;
  });
  page.y -= 8;
}

/** A table, split into several one under another when its columns don't fit, the columns shared out evenly. */
function drawTable(page: Pages, rows: string[][]) {
  const columns = Math.max(1, ...rows.map((row) => row.length));
  const tables = Math.ceil(columns / Math.floor(CONTENT_WIDTH / MIN_COLUMN_WIDTH));
  for (let t = 0; t < tables; t++) {
    const from = Math.floor((t * columns) / tables);
    const to = Math.floor(((t + 1) * columns) / tables);
    drawColumns(
      page,
      rows.map((row) => row.slice(from, to)),
      to - from,
    );
  }
}

/** Code on a gray band, long lines cut by letter count (monospace), every space kept. */
function drawCode(page: Pages, lines: string[]) {
  const letterWidth = (page.faces.width("M", "F3") * SMALL.size) / 1000;
  const perLine = Math.floor((CONTENT_WIDTH - 2 * CODE_INSET) / letterWidth);
  for (const line of lines.length > 0 ? lines : [""]) {
    const text = line.replace(/\t/g, "  ");
    // An empty line still takes its band.
    for (let from = 0; from === 0 || from < text.length; from += perLine) {
      page.ensure(SMALL.leading);
      page.rect(PAGE.margin, page.y - SMALL.leading, CONTENT_WIDTH, SMALL.leading, CODE_GRAY, true);
      page.y -= SMALL.leading;
      page.text(
        [{ text: text.slice(from, from + perLine), font: "F3" }],
        PAGE.margin + CODE_INSET,
        page.y + 3,
        SMALL.size,
      );
    }
  }
  page.y -= 9;
}

function drawBlock(page: Pages, block: MarkdownBlock) {
  switch (block.type) {
    case "heading": {
      const size = HEADING_SIZES[block.level - 1] ?? SMALLEST_HEADING;
      page.y -= block.level === 1 ? 10 : 8;
      page.paragraph(inlineRuns(block.text, "F2"), { size, leading: size * 1.35 });
      page.y -= 4;
      return;
    }
    case "paragraph":
      page.paragraph(inlineRuns(block.text), BODY);
      page.y -= 7;
      return;
    case "quote":
      page.paragraph(inlineRuns(block.text, "F4"), { ...BODY, indent: QUOTE_INDENT });
      page.y -= 7;
      return;
    case "list":
      block.items.forEach((item, n) => {
        page.paragraph(inlineRuns(item), { ...BODY, indent: LIST_INDENT, before: block.ordered ? `${n + 1}.` : "•" });
        page.y -= 2;
      });
      page.y -= 5;
      return;
    case "code":
      drawCode(page, block.lines);
      return;
    case "table":
      drawTable(page, block.rows);
      return;
    case "rule":
      page.ensure(12);
      page.y -= 6;
      page.line(PAGE.margin, page.y, PAGE.margin + CONTENT_WIDTH, page.y, RULE_GRAY);
      page.y -= 8;
      return;
  }
}

/**
 * Markdown, with an optional title, as a PDF file, in our own code: headings, paragraphs with **bold**, *italic* and
 * `code`, lists, quotes, code blocks, tables and rules. In the brand fonts when their files are there (embedded as
 * subsets, any letter they hold), else in the standard ones (`standard.ts`).
 */
export function markdownToPdf(
  markdown: string,
  options: { title?: string; fonts?: "brand" | "standard" } = {},
): Uint8Array {
  const brand = options.fonts === "standard" ? null : brandFonts();
  const faces: Faces = brand ? brandFaces(brand) : standardFaces();
  const page = new Pages(faces);
  if (options.title) {
    page.paragraph([{ text: options.title, font: "F2" }], TITLE);
    page.y -= 10;
  }
  for (const block of parseMarkdown(markdown)) drawBlock(page, block);
  return writePdf(page.pages, faces, options.title ?? "Documento");
}
