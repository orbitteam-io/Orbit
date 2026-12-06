/** Credentials masked in free text that leaves its place: logs, diagnostics, review blocks. */

import { CREDENTIAL_FIELD, CREDENTIAL_WORD } from "./names";
import { maskAfter, stickyEnd, type ValueEnd, valueEnds } from "./quotes";

/**
 * What stands between a name and its value: `=` or `:`, also percent-encoded as an address writes them (`%3D`, at
 * any depth of `%25`), and `=` as a code point (`=`, as a JSON writer that escapes HTML writes it).
 */
const IS = String.raw`(?:[=:]|%(?:25)*3[AD]|\\+u003d)`;

/**
 * `password=…`, `token: …`, up to its value. A name with nothing after it on its line takes the next line as its
 * value, unless that line names a credential itself: masking that name would leave its own value showing.
 */
const NAME_THEN_VALUE = new RegExp(
  String.raw`(?:${CREDENTIAL_WORD})\s*${IS}(?:[^\S\n]*(?=\S)|\s*(?![\w.-]*(?:${CREDENTIAL_WORD})\s*${IS})(?=\S))`,
  "gi",
);

/**
 * `"password": `, as JSON, a Python dict or a Ruby hash writes a field, up to its value: only a text, never an
 * empty one, since a number, a boolean or null under such a name is no credential.
 */
const QUOTED_FIELD = new RegExp(
  String.raw`${CREDENTIAL_FIELD}\\*["']\s*(?:=>?|:)\s*(?=\\*["'])(?!(\\*)(["'])\1\2)`,
  "gi",
);

/** A quoted text ending as a credential field's name ends (`"X-Api-Key"`). */
const NAME_TEXT = String.raw`\\*["'][^"'\\]*${CREDENTIAL_FIELD}\\*["']`;
/** A quoted text with no quote of its own, as a list keeps a name. */
const PLAIN_TEXT = String.raw`\\*["'](?:[^"'\\]|\\+[^"'\\])*\\*["']`;

/**
 * Two shapes only a record tells apart, where the record survives only as the JSON text it was written as (quoted
 * in a message, cut off in a result): the `value` beside a `name` that names a credential
 * (`"name":"X-Api-Key","value":"…"`), and the second text of a pair that opens a list or follows another pair
 * (`[["x-api-key","…"],["cookie","…"]]`). Not a list that goes on past its second text (`[["token","name","date"]]`),
 * nor one beside a list that plainly has one text or more than two (`[["id"],["token","asc"]]`).
 */
const RECORD_VALUE = new RegExp(
  String.raw`(?:(?<=["'])(?:name|key|header)\\*["']\s*:\s*${NAME_TEXT}\s*,\s*\\*["']value\\*["']\s*:|(?:\[|\]\s*,(?<!(?:\[\s*${PLAIN_TEXT}|,\s*${PLAIN_TEXT}\s*,\s*${PLAIN_TEXT})\s*\]\s*,))\s*\[\s*${NAME_TEXT}\s*,\s*(?!${PLAIN_TEXT}\s*(?:,|\]\s*,\s*\[\s*${PLAIN_TEXT}\s*(?:\]|,\s*${PLAIN_TEXT}\s*,))))\s*(?=\\*["'])`,
  "gi",
);

/** A quote written out: percent-encoded, an HTML entity (at any depth of `&amp;`), or a code point. */
const SPELLED_QUOTE = String.raw`%(?:25)*2[27]|&(?:amp;)*(?:quot|apos|#0*3[49]|#x0*2[27]);|\\+(?:u00|x)2[27]`;
const SPELLED_GAP = String.raw`(?:\s|\+|%(?:25)*20)*`;
/** A credential field whose quotes are written out, up to its value. */
const SPELLED_FIELD = new RegExp(
  `${CREDENTIAL_FIELD}(${SPELLED_QUOTE})${SPELLED_GAP}(?::|%(?:25)*3A)${SPELLED_GAP}`,
  "gi",
);
/** A written-out quote that can end a value: none with a backslash, plain or percent-encoded, before it. */
const SPELLED_CLOSING = new RegExp(String.raw`(?<!\\|%(?:25)*5C)(?:${SPELLED_QUOTE})`, "gi");
const TO_SPACE = /\S*/y;

/**
 * Value ends between written-out quotes: from the quote that opens the value, spelled as the one after its field's
 * name, to the next quote spelled the same; with none, to the first space. The written quotes are listed once.
 */
function spelledEnds(text: string): ValueEnd {
  let closings: Map<string, { places: number[]; next: number }> | undefined;
  const listClosings = () => {
    const found = new Map<string, { places: number[]; next: number }>();
    for (const match of text.matchAll(SPELLED_CLOSING)) {
      const spelling = match[0].toLowerCase();
      const list = found.get(spelling) ?? { places: [], next: 0 };
      list.places.push(match.index);
      found.set(spelling, list);
    }
    return found;
  };
  return (at, opener) => {
    const spelling = (opener[1] ?? "").toLowerCase();
    const spelledAt = (from: number) => text.slice(from, from + spelling.length).toLowerCase() === spelling;
    const start = at + spelling.length;
    if (!spelledAt(at) || spelledAt(start)) return at;
    closings ??= listClosings();
    const same = closings.get(spelling);
    if (same) while ((same.places[same.next] ?? Number.POSITIVE_INFINITY) < start) same.next++;
    const closing = same?.places[same.next];
    return closing === undefined ? stickyEnd(TO_SPACE, text, start) : closing + spelling.length;
  };
}

/** Credential shapes recognized on sight, and what each becomes. */
const SHAPES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bagm_[A-Za-z0-9_-]{6,}/g, "agm_***"],
  // A JSON writer may write `/` as `\/`.
  [/\b(Bearer|Basic)\s+(?:[A-Za-z0-9._~+/=-]|\\+\/){8,}/gi, "$1 ***"],
  [/\b(sk-(?:ant-)?[A-Za-z0-9_-]{12,})/g, "sk-***"],
  [/\b(gh[pousr]_[A-Za-z0-9._-]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, "gh_***"],
  [/\b(xox[abposr]-[A-Za-z0-9-]{10,})/g, "xox-***"],
  [/\b(AKIA[0-9A-Z]{16})\b/g, "AKIA***"],
];

/** Each pass in order: what opens a value, and how its end is found. */
const PASSES: ReadonlyArray<readonly [RegExp, (text: string) => ValueEnd]> = [
  [QUOTED_FIELD, valueEnds()],
  [SPELLED_FIELD, spelledEnds],
  [RECORD_VALUE, valueEnds()],
  [NAME_THEN_VALUE, valueEnds(true)],
];

/**
 * `text` with what looks like a credential masked: machine tokens, bearer headers, common key shapes,
 * `password=` and `token:` values, and fields named for a credential as JSON writes them, at any depth of JSON
 * inside a JSON string. An agent's own secrets are masked by their values before this (ADR 0027).
 */
export function redactCommon(text: string): string {
  let masked = text;
  for (const [shape, replacement] of SHAPES) masked = masked.replace(shape, replacement);
  for (const [opener, ends] of PASSES) masked = maskAfter(masked, opener, ends);
  return masked;
}

/**
 * `text` with the value after each match of the global `name` masked as `redactCommon` reads values: a quoted one
 * whole at any depth of writing, an unquoted one to its first space. `name` must end where the value starts.
 */
export const maskValuesAfter = (text: string, name: RegExp): string => maskAfter(text, name, valueEnds());
