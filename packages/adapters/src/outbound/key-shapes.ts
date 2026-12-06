/** Credential shapes that must not leave in an address or a message (ADR 0117). */

/** API keys and tokens: never in an address, never in a message. */
export const KEY_SHAPES =
  /\b(sk-[A-Za-z0-9_-]{12,}|sk-ant-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9._-]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})/g;

/**
 * Shapes a signed or presigned address carries on purpose: an AWS key id, a JWT. Searched with `replaceShapes`,
 * never with `String.replace`.
 */
export const SIGNED_SHAPES = /\b(AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,})/g;

/** The first line of a private key. */
export const PRIVATE_KEY = /-----BEGIN[A-Z0-9\s]*?\sPRIVATE\s+KEY/;

const WORD_STARTS = /\b(?=\w)/g;
/** A run of letters, digits, `_` and `-`, read from a set position. */
const TOKEN_RUN = /[\w-]*/y;

/** Where the run of token characters that starts at `from` ends. */
function runEnd(text: string, from: number): number {
  TOKEN_RUN.lastIndex = from;
  TOKEN_RUN.test(text);
  return TOKEN_RUN.lastIndex;
}

/**
 * What `text.replace(shapes, by)` gives, in linear time, for shapes that each start at a word and where only a
 * JWT begins with `eyJ`. A JWT's first part spans its whole run of token characters, so when one fails at a
 * start, every later start in that run fails as well and is skipped; `String.replace` would read the run again
 * from each, quadratic on a long run of `eyJ-`.
 */
export function replaceShapes(text: string, shapes: RegExp, by: string | ((found: string) => string)): string {
  const sticky = new RegExp(shapes.source, "y");
  const pieces: string[] = [];
  let copied = 0;
  let deadUntil = 0;
  for (const { index: start } of text.matchAll(WORD_STARTS)) {
    if (start < copied) continue;
    const jwtLike = text.startsWith("eyJ", start);
    if (jwtLike && start < deadUntil) continue;
    sticky.lastIndex = start;
    const found = sticky.exec(text)?.[0];
    if (found === undefined) {
      if (jwtLike) deadUntil = runEnd(text, start);
      continue;
    }
    pieces.push(text.slice(copied, start), typeof by === "string" ? by : by(found));
    copied = start + found.length;
  }
  pieces.push(text.slice(copied));
  return pieces.join("");
}

/** `text` with every key and signed shape replaced by `[REDACTED]`. */
export const maskKeyShapes = (text: string): string =>
  replaceShapes(text.replace(KEY_SHAPES, "[REDACTED]"), SIGNED_SHAPES, "[REDACTED]");
