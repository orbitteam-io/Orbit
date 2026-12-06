/**
 * Words someone typed or an agent wrote (a workspace, person or agent name, an address, a title, a note), as an
 * email prints them. Some emails reach people outside the workspace (an invitation), and mail clients turn a bare
 * domain, an address or a phone number into something to click or call. So every such text goes through
 * `inertText` before it is printed.
 *
 * The steps, in order: drop invisible characters (keeping the joiners and selectors that real writing needs), make
 * it one line, tame a flood of combining marks, cut it to its cap on whole characters, hide the digits of long
 * numbers that aren't one date or one span of years, then add a hair space after each separator inside a word and
 * inside any run of 30 characters without a space.
 */

import { isPhoneNumber, maskPhone } from "@cyryx-orbit/i18n/format";

/**
 * U+200A HAIR SPACE. Mail clients find links by scanning the text, so markup can't stop them, and a zero-width
 * character doesn't either (link scanners read it as part of the word). A real space ends every address, host and
 * scheme. This one is about 1/24 em wide, so "acme.dev" still reads as acme.dev.
 */
export const BREAK = " ";

/** The most characters a run may hold before it gets a `BREAK`. */
const LONGEST_RUN = 30;
/** The most combining marks kept on one character. */
const MARKS_KEPT = 4;
/** Hidden digits print as this. */
const HIDDEN_DIGIT = "•";
/** A long number keeps at most this many digits shown. */
const DIGITS_SHOWN = 4;
/** From this many digits in one run, a number is something a phone could dial. */
const DIALABLE = 7;

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const graphemes = (text: string) => Array.from(segmenter.segment(text), (s) => s.segment);
const codePoints = (text: string) => Array.from(text);

const isInvisible = (c: string) => /[\p{Cf}\p{Default_Ignorable_Code_Point}]/u.test(c);
const isPictograph = (c: string | undefined) => c !== undefined && /\p{Extended_Pictographic}/u.test(c);
const isSkinTone = (c: string | undefined) => c !== undefined && /\p{Emoji_Modifier}/u.test(c);
const isLetter = (c: string | undefined) => c !== undefined && /\p{L}/u.test(c);
const isLetterOrMark = (c: string | undefined) => c !== undefined && /[\p{L}\p{M}]/u.test(c);
const isDigit = (c: string) => /\p{Nd}/u.test(c);
const isSpace = (c: string) => /\s/u.test(c);

/** Whether an invisible character is part of writing where it stands, given what was kept before it and what comes next. */
function keepsInvisible(c: string, before: string | undefined, after: string | undefined): boolean {
  switch (c) {
    // An emoji sequence: a picture (with its skin tone or presentation) joined to the next picture.
    case "‍":
      return (isPictograph(before) || isSkinTone(before) || before === "️") && isPictograph(after);
    // A non-joiner between two letters (Persian and Indic scripts write with it).
    case "‌":
      return isLetterOrMark(before) && isLetter(after);
    // A presentation selector right after a picture.
    case "︎":
    case "️":
      return isPictograph(before);
    default:
      return false;
  }
}

/** The text without invisible characters, except the joiners and selectors that real writing needs where they stand. */
export function stripInvisible(value: string): string {
  const points = codePoints(value);
  const kept: string[] = [];
  for (let i = 0; i < points.length; i++) {
    const c = points[i] as string;
    if (!isInvisible(c)) {
      kept.push(c);
      continue;
    }
    let j = i + 1;
    while (j < points.length && isInvisible(points[j] as string)) j++;
    if (keepsInvisible(c, kept.at(-1), points[j])) kept.push(c);
  }
  return kept.join("");
}

/** One line: control characters and line or paragraph separators become spaces, and spaces never pile up. */
const oneLine = (text: string) =>
  text
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();

/** At most `MARKS_KEPT` combining marks on any character. */
function fewerMarks(text: string): string {
  let out = "";
  let marks = 0;
  for (const c of codePoints(text)) {
    marks = /\p{M}/u.test(c) ? marks + 1 : 0;
    if (marks <= MARKS_KEPT) out += c;
  }
  return out;
}

/**
 * At most `max` characters as a reader counts them, and at most four code points per character on average (one
 * character can chain hundreds of joiners), cut on whole characters and marked with "…".
 */
function capped(text: string, max: number): string {
  const parts = graphemes(text);
  const pointCap = 4 * max;
  const total = codePoints(text).length;
  if (parts.length <= max && total <= pointCap) return text;
  const kept: string[] = [];
  let points = 0;
  for (const part of parts) {
    const size = codePoints(part).length;
    if (kept.length >= max - 1) break;
    if (points + size > pointCap - 1) {
      // One character too long by itself: as much of it as fits, never ending on a joiner.
      const piece = codePoints(part)
        .slice(0, pointCap - 1 - points)
        .join("")
        .replace(/‍+$/u, "");
      if (piece) kept.push(piece);
      break;
    }
    kept.push(part);
    points += size;
  }
  return `${kept.join("").trimEnd()}…`;
}

const YEAR = (s: string) => /^[0-9]{4}$/.test(s) && Number(s) >= 1900 && Number(s) <= 2199;
const inRange = (s: string, low: number, high: number) =>
  /^[0-9]{1,2}$/.test(s) && Number(s) >= low && Number(s) <= high;

/** Whether a run of digits is one calendar date (day and month either way, or year first) or one short span of years. */
function isDateOrYears(run: string): boolean {
  const date = /^([0-9]{1,4})([-/.])([0-9]{1,2})\2([0-9]{1,4})$/.exec(run);
  if (date) {
    const [, a = "", , b = "", c = ""] = date;
    if (YEAR(a)) return inRange(b, 1, 12) && inRange(c, 1, 31);
    if (YEAR(c)) return (inRange(a, 1, 31) && inRange(b, 1, 12)) || (inRange(a, 1, 12) && inRange(b, 1, 31));
    return false;
  }
  const span = /^([0-9]{4})\s?[-/–—]\s?([0-9]{4})$/.exec(run);
  if (!span) return false;
  const [, from = "", to = ""] = span;
  return YEAR(from) && YEAR(to) && Number(to) > Number(from) && Number(to) - Number(from) <= 5;
}

/**
 * Hides digits a phone could dial. A run is digits joined by anything but letters; one with `DIALABLE` digits or
 * more that isn't exactly a date or a span of years hides its groups from the last one back, until no more than
 * `DIGITS_SHOWN` digits show.
 */
function hideLongNumbers(text: string): string {
  return text.replace(/\p{Nd}(?:[^\p{L}\p{Nd}]*\p{Nd})*/gu, (run) => {
    const digits = codePoints(run).filter(isDigit).length;
    if (digits < DIALABLE || isDateOrYears(run)) return run;
    const pieces = run.split(/(\p{Nd}+)/u);
    let shown = digits;
    for (let i = pieces.length - 1; i >= 0 && shown > DIGITS_SHOWN; i--) {
      const piece = pieces[i] as string;
      if (!/^\p{Nd}+$/u.test(piece)) continue;
      const size = codePoints(piece).length;
      pieces[i] = HIDDEN_DIGIT.repeat(size);
      shown -= size;
    }
    return pieces.join("");
  });
}

/** ".", ":", "@" and "\", and the characters that read as one of them (full width, ideographic, small forms). */
const isSeparator = (c: string) => [".", ":", "@", "\\", "。"].includes(c.normalize("NFKC"));

/** Whether what follows a separator keeps it inside a word: anything but a space, an end or punctuation (a path's "/" and another separator do count). */
function insideWord(next: string | undefined): boolean {
  if (next === undefined || isSpace(next)) return false;
  const plain = next.normalize("NFKC");
  return !/^\p{P}/u.test(plain) || plain.startsWith("/") || isSeparator(next);
}

/** A `BREAK` after every separator inside a word, and inside every run of more than `LONGEST_RUN` characters. */
function withBreaks(text: string): string {
  const parts = graphemes(text);
  let out = "";
  let run = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] as string;
    if (isSpace(part)) {
      out += part;
      run = 0;
      continue;
    }
    if (run === LONGEST_RUN) {
      out += BREAK;
      run = 0;
    }
    out += part;
    run++;
    if (isSeparator(part) && insideWord(parts[i + 1])) {
      out += BREAK;
      run = 0;
    }
  }
  return out;
}

/**
 * Typed text for an email's body, the same string in the HTML and the plain-text part (the layout escapes it for
 * HTML): one line, at most `max` characters, nothing a mail client turns into a link or offers to call, and no run
 * of more than 30 characters without a break.
 */
export function inertText(value: string, max = 64): string {
  const clean = fewerMarks(oneLine(stripInvisible(value)));
  return withBreaks(hideLongNumbers(capped(clean, max)));
}

/**
 * A chat surface's sender as an email prints it: a phone number formatted with its middle digits as dots, which no
 * mail client offers to call, anything else (a handle) through `inertText`.
 */
export const inertSender = (value: string) => (isPhoneNumber(value) ? maskPhone(value) : inertText(value));
