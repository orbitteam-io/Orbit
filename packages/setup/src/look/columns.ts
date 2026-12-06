/**
 * Measuring text the way a terminal lays it out: colors take no room, East Asian wide characters and emoji take two
 * columns, combining marks and zero-width characters none.
 */

// biome-ignore lint/suspicious/noControlCharactersInRegex: color escapes are exactly what is measured out
const STYLE_ESCAPE = /\x1b\[[0-9;]*m/g;

/** wcwidth's wide and fullwidth ranges, and the emoji blocks. */
const DOUBLE_WIDTH =
  /[ᄀ-ᅟ〈〉⺀-〾぀-꓏ꥠ-꥿가-힣豈-﫿︐-︙︰-﹯＀-｠￠-￦\u{1f300}-\u{1f64f}\u{1f900}-\u{1f9ff}\u{20000}-\u{3fffd}]/u;
/** Nonspacing and enclosing marks (variation selectors too) and format characters (zero-width space, joiners). */
const NO_WIDTH = /[\p{Mn}\p{Me}\p{Cf}]/u;

/** `text` without its color escapes. */
export const plain = (text: string): string => text.replace(STYLE_ESCAPE, "");

/** The columns one character takes. */
export function charWidth(ch: string): 0 | 1 | 2 {
  if (DOUBLE_WIDTH.test(ch)) return 2;
  if (NO_WIDTH.test(ch)) return 0;
  return 1;
}

/** The columns `text` takes on a terminal, its colors left out. */
export function visible(text: string): number {
  let sum = 0;
  for (const ch of plain(text)) sum += charWidth(ch);
  return sum;
}

/**
 * The rows `line` fills on a terminal `columns` wide. The terminal folds it, and a wide character that would straddle
 * the edge starts the next row instead.
 */
export function rowsOf(line: string, columns: number): number {
  let row = 1;
  let used = 0;
  for (const ch of plain(line)) {
    const width = charWidth(ch);
    if (used + width > columns) {
      row += 1;
      used = width;
    } else used += width;
  }
  return row;
}

/** The rows a set of lines fills on a terminal `columns` wide. */
export const rowsOfAll = (lines: readonly string[], columns: number): number =>
  lines.reduce((sum, line) => sum + rowsOf(line, columns), 0);

/**
 * `text`, colors dropped, made to fit `room` columns with `ellipsis` marking what was left out: from its end, or from
 * its start when `keepEnd` (a typed answer shows what was typed last).
 */
export function clip(text: string, room: number, ellipsis: string, keepEnd = false): string {
  if (visible(text) <= room) return text;
  const chars = [...plain(text)];
  const order = keepEnd ? chars.reverse() : chars;
  let used = visible(ellipsis);
  let take = 0;
  for (const ch of order) {
    used += charWidth(ch);
    if (used > room) break;
    take += 1;
  }
  const kept = order.slice(0, take);
  return keepEnd ? ellipsis + kept.reverse().join("") : kept.join("") + ellipsis;
}

/**
 * Words laid onto lines of at most `width` columns, paragraph by paragraph. A word wider than a line (a URL) is never
 * broken: it gets a line to itself.
 */
export function wrap(text: string, width: number): string[] {
  return text.split("\n").flatMap((paragraph) => {
    const out: string[] = [];
    let current = "";
    for (const word of paragraph.split(" ")) {
      const fits = current === "" || visible(current) + 1 + visible(word) <= width;
      if (fits) current = current === "" ? word : `${current} ${word}`;
      else {
        out.push(current);
        current = word;
      }
    }
    out.push(current);
    return out;
  });
}

/** A duration as a person reads it on a wait: "12s", "1m 04s". */
export function elapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds - minutes * 60;
  if (minutes === 0) return `${rest}s`;
  return `${minutes}m ${rest < 10 ? `0${rest}` : rest}s`;
}
