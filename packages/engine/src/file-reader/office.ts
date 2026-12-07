import { decodeXmlEntities, tableToCsv } from "../format";

/** Rows of a sheet read, at most. */
const MOST_ROWS = 5000;
/** Excel's last column (XFD): a cell past it is no real cell, and would make every row that wide. */
const MOST_COLUMNS = 16_384;

// Office files are untrusted: every pattern here runs in linear time.

/** The text runs of Office XML, one line per paragraph; a run with nothing captured (a tab, a cell's end) is a tab. */
function paragraphsOf(xml: string, paragraphEnd: RegExp, run: RegExp): string {
  const lines = xml.split(paragraphEnd).map((paragraph) => {
    let line = "";
    for (const found of paragraph.matchAll(run)) line += found[1] === undefined ? "\t" : decodeXmlEntities(found[1]);
    return line.trimEnd();
  });
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A Word document's text (`word/document.xml`): runs, tabs, and a tab after each table cell. */
export const docxText = (xml: string) =>
  paragraphsOf(xml, /<\/w:p>/, /<w:t(?:\s[^<>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<\/w:tc>/g);

/** A slide's text (`ppt/slides/slideN.xml`). */
export const pptxText = (xml: string) => paragraphsOf(xml, /<\/a:p>/, /<a:t(?:\s[^<>]*)?>([^<]*)<\/a:t>/g);

const SHEET_TEXT = /<t(?:\s[^<>]*)?>([^<]*)<\/t>/g;
/** A shared or inline string: its `<t>` runs joined. */
const stringOf = (xml: string) => {
  let text = "";
  for (const found of xml.matchAll(SHEET_TEXT)) text += decodeXmlEntities(found[1] ?? "");
  return text;
};

/** What each `<open>…</close>` holds, in order: the last piece after `close` is no element; one pass, no backtracking. */
function contentsOf(xml: string, open: string, close: string): string[] {
  const contents: string[] = [];
  const pieces = xml.split(close);
  pieces.pop();
  for (const piece of pieces) {
    const at = piece.indexOf(open);
    if (at >= 0) contents.push(piece.slice(at + open.length));
  }
  return contents;
}

const CELL_START = /<c\b([^<>]*?)(\/?)>/g;

interface Cell {
  attributes: string;
  /** Empty when the cell closes itself. */
  content: string;
}

/** Each `<c …>` of a sheet. Once no `</c>` is left, only the cells that close themselves are still read. */
function cellsOf(xml: string): Cell[] {
  const cells: Cell[] = [];
  let closings = true;
  CELL_START.lastIndex = 0;
  for (let found = CELL_START.exec(xml); found; found = CELL_START.exec(xml)) {
    const attributes = found[1] ?? "";
    if (found[2]) {
      cells.push({ attributes, content: "" });
      continue;
    }
    if (!closings) continue;
    const start = found.index + found[0].length;
    const end = xml.indexOf("</c>", start);
    if (end < 0) {
      closings = false;
      continue;
    }
    cells.push({ attributes, content: xml.slice(start, end) });
    CELL_START.lastIndex = end + "</c>".length;
  }
  return cells;
}

/** A column's letters as its index from 0 (`A` 0, `AB` 27). */
const columnOf = (letters: string) => {
  let index = 0;
  for (const letter of letters) index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
};

const attribute = (name: string) => new RegExp(`\\b${name}="([^"]*)"`);
const ID = /\bId="([^"]+)"/;
const TARGET = /\bTarget="([^"]+)"/;
const NAME = attribute("name");
const SHEET_ID = /\br:id="([^"]+)"/;
const CELL_REF = /\br="([A-Z]+)(\d+)"/;
const CELL_TYPE = /\bt="(\w+)"/;
const CELL_VALUE = /<v>([^<]*)<\/v>/;

/** The sheets in the workbook's order: their names and parts, through the workbook's relationships. */
function sheetsOf(part: (path: string) => string | null): { name: string; target: string }[] {
  const targets = new Map<string, string>();
  for (const [relationship] of (part("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\b[^<>]*>/g)) {
    const id = ID.exec(relationship)?.[1];
    const target = TARGET.exec(relationship)?.[1];
    if (id && target) targets.set(id, target.replace(/^\/?xl\//, ""));
  }
  return [...(part("xl/workbook.xml") ?? "").matchAll(/<sheet\b[^<>]*>/g)].map(([sheet], n) => ({
    name: decodeXmlEntities(NAME.exec(sheet)?.[1] ?? `Sheet${n + 1}`),
    target: targets.get(SHEET_ID.exec(sheet)?.[1] ?? "") ?? `worksheets/sheet${n + 1}.xml`,
  }));
}

/** A cell's value as text: a shared string, an inline one, TRUE/FALSE, or the value as written. */
function cellText(cell: Cell, strings: string[]): string {
  const type = CELL_TYPE.exec(cell.attributes)?.[1];
  const value = CELL_VALUE.exec(cell.content)?.[1];
  if (type === "s") return strings[Number(value)] ?? "";
  if (type === "inlineStr") return stringOf(cell.content);
  if (type === "b") return value === "1" ? "TRUE" : "FALSE";
  return decodeXmlEntities(value ?? "");
}

/** One sheet as CSV under its name, cut at `MOST_ROWS` rows with a line that says so. */
function sheetText(name: string, xml: string, strings: string[]): string {
  const grid: string[][] = [];
  let cut = false;
  for (const cell of cellsOf(xml)) {
    const ref = CELL_REF.exec(cell.attributes);
    if (!ref) continue;
    const row = Number(ref[2]) - 1;
    if (row >= MOST_ROWS) {
      cut = true;
      continue;
    }
    const column = columnOf(ref[1] ?? "A");
    if (column >= MOST_COLUMNS) continue;
    grid[row] ??= [];
    (grid[row] as string[])[column] = cellText(cell, strings);
  }
  const width = Math.max(0, ...grid.map((row) => row?.length ?? 0));
  const rows = Array.from(grid, (row) => Array.from({ length: width }, (_, k) => row?.[k] ?? ""));
  const csv = rows.length ? tableToCsv(rows[0] ?? [], rows.slice(1)) : "(empty)";
  return `## Sheet: ${name}\n${csv}${cut ? `\n[Only the first ${MOST_ROWS} rows are shown.]` : ""}`;
}

/** Every sheet of a workbook as CSV under its name (shared strings, inline strings, numbers and booleans). */
export function xlsxText(part: (path: string) => string | null): string {
  const strings = contentsOf(part("xl/sharedStrings.xml") ?? "", "<si>", "</si>").map(stringOf);
  return sheetsOf(part)
    .map(({ name, target }) => sheetText(name, part(`xl/${target}`) ?? "", strings))
    .join("\n\n");
}
