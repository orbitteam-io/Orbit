/** Reading a command-line tool's output for the person: the line that says what went wrong, a full disk, a short cut. */

/**
 * A crash's stack frame (`at fn (/x/y.js:1:2)`, `at /x/y.js:1:2`) or the Node.js version line it ends with. There is
 * no leading `\s*`: before a word boundary it would backtrack over every run of spaces, quadratic on output full of
 * them, and the line is trimmed anyway.
 */
const STACK_FRAME = /\bat (?:async |new )?(?:[^\s()]+ \([^)]*\)|\/\S+|file:\/\/\S+|node:\S+)|\bNode\.js v[\d.]+/g;
/** Something named between quotes of any common kind, as cmd.exe names a program it can't find. */
const NAMES_IN_QUOTES =
  /['"\u2018\u201C\u201E\u00AB][^'"\u2019\u201D\u00BB\s][^'"\u2019\u201D\u00BB]*['"\u2019\u201D\u00BB]/;
/** `Error: …`, `TypeError: …`, `ENOSPC: …`, `error: …`. */
const NAMES_AN_ERROR = /(?:\w*Error|\bE[A-Z]{3,}|\berror)\b:/;

/**
 * The line that says what went wrong: the last one naming an error, else the last line, with stack frames and the
 * Node.js version taken out; empty when nothing else was said. cmd.exe wraps "not found" over two lines in every
 * language, and the second alone doesn't name the program, so a last line that carries on from one naming something
 * in quotes (it starts in lower case and the one before has no closing punctuation) comes with that one.
 */
export function errorLineOf(output: string): string {
  const lines: string[] = [];
  for (const raw of output.replace(STACK_FRAME, "").split("\n")) {
    const line = raw.trim();
    if (line) lines.push(line);
  }
  const named = lines.filter((line) => NAMES_AN_ERROR.test(line)).at(-1);
  if (named) return named;
  const last = lines.at(-1) ?? "";
  const before = lines.length > 1 ? (lines.at(-2) ?? "") : "";
  const carriesOn = NAMES_IN_QUOTES.test(before) && /^\p{Ll}/u.test(last) && !/[.!?:;]$/.test(before);
  return carriesOn ? `${before} ${last}` : last;
}

/** Whether a program says its disk, or its user's quota, is full. */
export const saysDiskFull = (said: string): boolean =>
  /\b(?:ENOSPC|EDQUOT)\b|no space left on device|disk quota exceeded/i.test(said);

/** `text` in at most `max` characters: a longer one cut after its last whole word, ending in "…". */
export function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  // Never leave half of a surrogate pair at the cut.
  const head = text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "");
  const lastSpace = head.lastIndexOf(" ");
  const kept = lastSpace > 0 ? head.slice(0, lastSpace) : head;
  return `${kept.trimEnd()}…`;
}
