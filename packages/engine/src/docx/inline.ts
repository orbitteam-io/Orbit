import type { Inline } from "./xml";

const isSpace = (letter: string) => /\s/.test(letter);

/**
 * The first index at or after `from` whose letter `stops`, or the text's length. Searches whose `from` only grows
 * reuse the last answer while `from` hasn't passed it, so together they read the text once; any `from` still gets the
 * right answer.
 */
function forwardFinder(text: string, stops: (letter: string) => boolean) {
  let askedFrom = Number.POSITIVE_INFINITY;
  let found = 0;
  return (from: number) => {
    if (from >= askedFrom && from <= found) return found;
    let at = from;
    while (at < text.length && !stops(text.charAt(at))) at++;
    askedFrom = from;
    found = at;
    return at;
  };
}

/**
 * The inline marks of `text` as `[start, end)`, where this pattern finds them, the first of its forms that fits at
 * each place, then on past it:
 *   /\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_|\[[^\]]+\]\([^)\s]+\)/g
 * By index, each closing letter looked for from a place that only moves forward: the pattern itself reads the rest
 * of the text again from each `[`, `*`, `` ` `` or `_` that nothing closes, quadratic in the text's length.
 */
export function inlineMarks(text: string): [number, number][] {
  const length = text.length;
  const nextStar = forwardFinder(text, (letter) => letter === "*");
  const nextTick = forwardFinder(text, (letter) => letter === "`");
  const nextUnderscore = forwardFinder(text, (letter) => letter === "_");
  const nextBracket = forwardFinder(text, (letter) => letter === "]");
  const addressEnd = forwardFinder(text, (letter) => letter === ")" || isSpace(letter));
  /** One past the closing letter found at `close`, when it is in the text. */
  const after = (close: number) => (close < length ? close + 1 : -1);

  const strong = (start: number) => {
    const close = nextStar(start + 2);
    return close > start + 2 && text.charAt(close + 1) === "*" ? close + 2 : -1;
  };
  /** `*x*` or `_x_`: what follows the mark opens it (there, not a space, not the mark again). */
  const emphasis = (start: number, mark: string, next: (from: number) => number) => {
    const following = text.charAt(start + 1);
    if (following === "" || following === mark || isSpace(following)) return -1;
    return after(next(start + 2));
  };
  const code = (start: number) => {
    const close = nextTick(start + 1);
    return close > start + 1 && close < length ? close + 1 : -1;
  };
  const link = (start: number) => {
    const close = nextBracket(start + 1);
    if (close <= start + 1 || text.charAt(close + 1) !== "(") return -1;
    const end = addressEnd(close + 2);
    return end > close + 2 && text.charAt(end) === ")" ? end + 1 : -1;
  };
  /** Where a mark that starts at `start` ends, or -1. */
  const markEnd = (start: number): number => {
    switch (text.charAt(start)) {
      case "*": {
        const bold = text.charAt(start + 1) === "*" ? strong(start) : -1;
        return bold >= 0 ? bold : emphasis(start, "*", nextStar);
      }
      case "`":
        return code(start);
      case "_":
        return emphasis(start, "_", nextUnderscore);
      case "[":
        return link(start);
      default:
        return -1;
    }
  };

  const marks: [number, number][] = [];
  let at = 0;
  while (at < length) {
    const end = markEnd(at);
    if (end < 0) at++;
    else {
      marks.push([at, end]);
      at = end;
    }
  }
  return marks;
}

const LINK = /^\[([^\]]+)\]\(([^)\s]+)\)$/;
/** Only these addresses become links; any other stays as the words that were written. */
const LINKABLE = /^(https?:|mailto:)/i;

/** One mark as a run: **bold**, `code`, a [link](address) noted in `links`, or *italic* / _italic_. */
function markInline(mark: string, links: string[]): Inline {
  if (mark.startsWith("**")) return { text: mark.slice(2, -2), bold: true };
  if (mark.startsWith("`")) return { text: mark.slice(1, -1), code: true };
  if (mark.startsWith("[")) {
    const found = LINK.exec(mark);
    const address = found?.[2] ?? "";
    if (!found || !LINKABLE.test(address)) return { text: mark };
    links.push(address);
    return { text: found[1] ?? "", link: links.length };
  }
  return { text: mark.slice(1, -1), italic: true };
}

/** Inline Markdown as runs; each link's address is added to `links`, and its run carries its number. */
export function inlinesOf(text: string, links: string[]): Inline[] {
  const inlines: Inline[] = [];
  let plainFrom = 0;
  for (const [start, end] of inlineMarks(text)) {
    if (start > plainFrom) inlines.push({ text: text.slice(plainFrom, start) });
    inlines.push(markInline(text.slice(start, end), links));
    plainFrom = end;
  }
  if (plainFrom < text.length) inlines.push({ text: text.slice(plainFrom) });
  return inlines;
}
