/**
 * Where a credential's value ends in text, however many times the text around it was written as a JSON string.
 * Each such writing doubles the backslashes before a quote and adds one, so a quote's backslashes say how deep it
 * sits. Every quote is listed once per text and passed once from start to end, so the time stays linear.
 */

const BACKSLASH = 92;

/** Where the run of backslashes that starts at `at` ends. */
function pastBackslashes(text: string, at: number): number {
  let end = at;
  while (text.charCodeAt(end) === BACKSLASH) end++;
  return end;
}

/** One kind of quote in a text: each place, its backslashes, and which depths stand open at the place reached. */
class QuoteIndex {
  readonly places: number[] = [];
  readonly depths: number[] = [];
  /** The first place not passed yet; values are asked for in order from the text's start. */
  next = 0;
  /** Backslash counts met an odd number of times among the places passed: a string written that way is open. */
  readonly open = new Set<number>();

  constructor(text: string, quote: string) {
    for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) {
      let start = at;
      while (text.charCodeAt(start - 1) === BACKSLASH) start--;
      this.places.push(at);
      this.depths.push(at - start);
    }
  }

  /** Passes every place up to and including `until`. */
  passTo(until: number): void {
    while ((this.places[this.next] ?? Number.POSITIVE_INFINITY) <= until) {
      const depth = this.depths[this.next] ?? 0;
      if (this.open.has(depth)) this.open.delete(depth);
      else this.open.add(depth);
      this.next++;
    }
  }
}

const WHITESPACE = /\s/;
/** What may follow a quote that closes the string a value sits in. */
const AFTER_CLOSING = /[,}\]:\s]/;
/** What a shell reads as one word with a quoted value before it (`TOKEN="abc"def`). */
const SHELL_WORD = /[^\s"'\\,;&|<>()[\]{}]*/y;

/** Where a sticky `pattern` that also matches nothing ends when read from `at`. */
export function stickyEnd(pattern: RegExp, text: string, at: number): number {
  pattern.lastIndex = at;
  pattern.test(text);
  return pattern.lastIndex;
}

/**
 * An unquoted value's end: its first space, a line end or tab as JSON writes them (`\n`, `\r`, `\t`), or a quote,
 * plain or with backslashes, followed by `,`, `}`, `]`, `:`, a space or the text's end. Whether such a quote really
 * ends it is for the caller to say. Each run of backslashes is stepped over once.
 */
function bareEnd(text: string, from: number): number {
  let at = from;
  for (;;) {
    const char = text.charAt(at);
    if (char === "" || WHITESPACE.test(char)) return at;
    const past = pastBackslashes(text, at);
    const next = text.charAt(past);
    if (next === '"' || next === "'") {
      const after = text.charAt(past + 1);
      if (after === "" || AFTER_CLOSING.test(after)) return at;
      at = past + 1;
    } else if (past > at) {
      if (next === "n" || next === "r" || next === "t") return at;
      at = past;
    } else {
      at++;
    }
  }
}

/** For one text, where the value that starts at a place ends; an end at the start masks nothing. */
export type ValueEnd = (at: number, opener: RegExpExecArray) => number;

/**
 * Value ends for `text`. A quoted value runs to the quote written with as many backslashes as its opening one (or
 * that many plus escaped backslashes of its own), or with fewer, where the string around it ended first; without
 * such a quote it is masked up to its next one. An unquoted value runs to `bareEnd`, and stops at a quote only where
 * a string written the same way stands open before the value (`"line":"token: …"},{"line":"password: …"}`), so a
 * following name and value are read on their own; otherwise the quote belongs to the value (`PASSWORD=ab",cd`).
 * With `shellWord`, a quoted value takes along what a shell reads as one word with it.
 */
export function valueEnds(shellWord = false): (text: string) => ValueEnd {
  return (text) => {
    const indexes = new Map<string, QuoteIndex>();
    const indexOf = (quote: string): QuoteIndex => {
      let index = indexes.get(quote);
      if (!index) {
        index = new QuoteIndex(text, quote);
        indexes.set(quote, index);
      }
      return index;
    };

    const bare = (from: number): number => {
      let end = bareEnd(text, from);
      for (;;) {
        const quoteAt = pastBackslashes(text, end);
        const quote = text.charAt(quoteAt);
        if (quote !== '"' && quote !== "'") return end;
        const index = indexOf(quote);
        index.passTo(from - 1);
        if (index.open.has(quoteAt - end)) return end;
        end = bareEnd(text, quoteAt + 1);
      }
    };

    /** Whether a string whose quotes carry `depth` backslashes is open before `at`. */
    const insideString = (depth: number, at: number): boolean =>
      ['"', "'"].some((quote) => {
        const index = indexOf(quote);
        index.passTo(at - 1);
        return index.open.has(depth);
      });

    return (at, opener) => {
      const quoteAt = pastBackslashes(text, at);
      const quote = text.charAt(quoteAt);
      if (quote !== '"' && quote !== "'") return bare(at);
      const depth = quoteAt - at;
      // With backslashes, a quote is one only inside a string whose own quotes carry half as many. After a bare
      // name with no such string open, it is a character of the value (`PASSWORD=\"ab\",cd`).
      if (depth > 0 && !/["']/.test(opener[0]) && !insideString((depth - 1) >> 1, at)) return bare(at);
      const index = indexOf(quote);
      index.passTo(quoteAt);
      let closing = depth === 0 ? index.places[index.next] : undefined;
      for (let i = index.next; i < index.places.length; i++) {
        const own = index.depths[i] ?? 0;
        if (own < depth || (own - depth) % (2 * depth + 2) === 0) {
          closing = index.places[i];
          break;
        }
      }
      if (closing === undefined) return bare(quoteAt + 1);
      return shellWord ? stickyEnd(SHELL_WORD, text, closing + 1) : closing + 1;
    };
  };
}

/** `text` with the value after each match of the global `opener` replaced by `***`, as far as `endsFor` says. */
export function maskAfter(text: string, opener: RegExp, endsFor: (text: string) => ValueEnd): string {
  let ends: ValueEnd | undefined;
  const pieces: string[] = [];
  let copied = 0;
  opener.lastIndex = 0;
  for (let found = opener.exec(text); found !== null; found = opener.exec(text)) {
    const start = found.index + found[0].length;
    ends ??= endsFor(text);
    const end = ends(start, found);
    if (end > start) {
      pieces.push(text.slice(copied, start), "***");
      copied = end;
    }
    opener.lastIndex = Math.max(end, found.index + 1);
  }
  if (copied === 0) return text;
  pieces.push(text.slice(copied));
  return pieces.join("");
}
