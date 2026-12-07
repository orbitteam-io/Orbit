/** Block-level Markdown, enough for reports and plans; Word documents read it too (`docx.ts`). */
export type MarkdownBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "quote"; text: string }
  | { type: "code"; lines: string[] }
  | { type: "table"; rows: string[][] }
  | { type: "rule" };

const HEADING = /^(#{1,6})\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{2,}/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
/** A line that starts another block ends a paragraph. */
const ENDS_PARAGRAPH = /^(#{1,6}\s|```|>|\s*[-*+]\s|\s*\d+[.)]\s|\s*\|)/;

const blank = (line: string) => line.trim() === "";
const isFence = (line: string) => line.trim().startsWith("```");
const isTableRow = (line: string) => line.trim().startsWith("|");
const tableCells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());

/** Reads the lines one block at a time. */
class Lines {
  private at = 0;
  constructor(private readonly lines: string[]) {}
  get done() {
    return this.at >= this.lines.length;
  }
  peek(ahead = 0) {
    return this.lines[this.at + ahead] ?? "";
  }
  take() {
    return this.lines[this.at++] ?? "";
  }
  skip(count = 1) {
    this.at += count;
  }
  /** The lines from here while `keep` holds, taken. */
  takeWhile(keep: (line: string) => boolean): string[] {
    const taken: string[] = [];
    while (!this.done && keep(this.peek())) taken.push(this.take());
    return taken;
  }
}

function nextBlock(lines: Lines): MarkdownBlock {
  const line = lines.peek();
  if (isFence(line)) {
    lines.skip();
    const code = lines.takeWhile((next) => !isFence(next));
    // The closing fence, or past the end when there's none.
    lines.skip();
    return { type: "code", lines: code };
  }
  const heading = HEADING.exec(line);
  if (heading) {
    lines.skip();
    return { type: "heading", level: heading[1]?.length ?? 1, text: heading[2] ?? "" };
  }
  if (RULE.test(line)) {
    lines.skip();
    return { type: "rule" };
  }
  if (isTableRow(line) && TABLE_DIVIDER.test(lines.peek(1))) {
    lines.skip(2);
    return { type: "table", rows: [tableCells(line), ...lines.takeWhile(isTableRow).map(tableCells)] };
  }
  const ordered = NUMBERED.test(line);
  if (ordered || BULLET.test(line)) {
    const item = ordered ? NUMBERED : BULLET;
    const items = lines.takeWhile((next) => item.test(next)).map((next) => item.exec(next)?.[1] ?? "");
    return { type: "list", ordered, items };
  }
  if (line.startsWith(">")) {
    const quoted = lines.takeWhile((next) => next.startsWith(">")).map((next) => next.replace(/^>\s?/, ""));
    return { type: "quote", text: quoted.join(" ") };
  }
  const paragraph = lines.takeWhile((next) => !blank(next) && !ENDS_PARAGRAPH.test(next));
  // A line that looks like the start of a block but isn't one (a lone "| a" with no divider) is a paragraph alone.
  if (paragraph.length === 0) paragraph.push(lines.take());
  return { type: "paragraph", text: paragraph.map((next) => next.trim()).join(" ") };
}

/** The blocks of a Markdown text, in order; blank lines only separate them. */
export function parseMarkdown(markdown: string): MarkdownBlock[] {
  const lines = new Lines(markdown.replace(/\r\n?/g, "\n").split("\n"));
  const blocks: MarkdownBlock[] = [];
  while (!lines.done) {
    if (blank(lines.peek())) lines.skip();
    else blocks.push(nextBlock(lines));
  }
  return blocks;
}
