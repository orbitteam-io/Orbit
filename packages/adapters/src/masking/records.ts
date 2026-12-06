/** Credentials masked inside records, before they are written as text. */

import { CREDENTIAL_WORD, NAMES_A_CREDENTIAL } from "./names";

/** An option named for a secret as one argument of a list (`--password`, `-api-key`). */
const SECRET_OPTION = new RegExp(`^--?[\\w-]*(?:${CREDENTIAL_WORD})[\\w-]*$`, "i");

/** A number after an option named in the plural is a count (`--max-tokens 4096`), not a credential. */
const isCount = (option: string, value: string): boolean => /s$/i.test(option) && /^\d+$/.test(value);

/** Two texts: in a list of such, a name and its value, as headers are kept (`[["x-api-key", "…"], …]`). */
const isPair = (item: unknown): item is [string, string] =>
  Array.isArray(item) && item.length === 2 && item.every((part) => typeof part === "string");

/** Fields that hold the name a record's `value` goes by (`{"name": "Authorization", "value": "…"}`). */
const NAMING_FIELD = /^(?:name|key|header)$/i;

/** How deep texts that are themselves JSON get opened, and the longest opened: time stays linear. */
const MAX_JSON_DEPTH = 4;
const MAX_JSON_LENGTH = 1_000_000;

/** A text that is itself a JSON record or list, written back with its credentials masked; undefined when it holds none. */
function maskedJsonText(text: string, rule: (text: string) => string, depth: number): string | undefined {
  if (depth >= MAX_JSON_DEPTH || text.length > MAX_JSON_LENGTH || !/^\s*[[{]/.test(text)) return undefined;
  // A text nested too deep to walk throws as surely as one that isn't JSON: both are left to the text rule.
  try {
    const parsed: unknown = JSON.parse(text);
    const written = JSON.stringify(maskSecretFields(parsed, rule, false, depth + 1));
    // Rewriting drops the text's layout and rounds long numbers, so it happens only when something changed.
    return written === JSON.stringify(parsed) ? undefined : written;
  } catch {
    return undefined;
  }
}

/** Whether item `i` of a list follows an option named for a secret, and is its value. */
function followsSecretOption(list: unknown[], i: number): boolean {
  const item = list[i];
  const option = list[i - 1];
  return (
    typeof item === "string" &&
    !item.startsWith("-") &&
    typeof option === "string" &&
    SECRET_OPTION.test(option) &&
    !isCount(option, item)
  );
}

/**
 * `value` with its credentials masked at any depth. Under a field named for a credential every text becomes `***`
 * (an empty one stays empty); numbers, booleans and null stay, being counts and switches. Also masked: the argument
 * after an option named for a secret, the second text of each pair in a list of pairs, and the `value` of a record
 * whose name is a credential's. Every other text goes through `rule` as it is, and a text that is itself JSON is
 * opened, masked the same way and written back.
 */
export function maskSecretFields(
  value: unknown,
  rule: (text: string) => string = (text) => text,
  named = false,
  depth = 0,
): unknown {
  const walk = (child: unknown, secret: boolean): unknown => maskSecretFields(child, rule, named || secret, depth);
  if (typeof value === "string") {
    if (named) return value === "" ? value : "***";
    return maskedJsonText(value, rule, depth) ?? rule(value);
  }
  if (Array.isArray(value)) {
    // A single pair is two names (`"required": ["password", "email"]`); only a list of pairs is names and values.
    if (value.every(isPair)) {
      return value.map(([name, second]) => [walk(name, false), walk(second, NAMES_A_CREDENTIAL.test(name))]);
    }
    return value.map((item, i) => walk(item, followsSecretOption(value, i)));
  }
  if (value === null || typeof value !== "object") return value;
  const fields = Object.entries(value);
  const namesCredential = fields.some(
    ([key, field]) => NAMING_FIELD.test(key) && typeof field === "string" && NAMES_A_CREDENTIAL.test(field),
  );
  return Object.fromEntries(
    fields.map(([key, field]) => [
      key,
      walk(field, NAMES_A_CREDENTIAL.test(key) || (namesCredential && /^value$/i.test(key))),
    ]),
  );
}

/** A service's own credential field (`access_token`, a Page's `page_access_token`), never a page cursor. */
const SERVICE_TOKEN = /(^|_)(access|refresh)_?token$/i;

/**
 * An answer without its credential fields, at any depth: a list of a person's Facebook Pages carries each Page's
 * access token, which would let an agent act around its approvals.
 */
export function withoutTokens(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutTokens);
  if (value === null || typeof value !== "object") return value;
  const kept = Object.entries(value).filter(([key]) => !SERVICE_TOKEN.test(key));
  return Object.fromEntries(kept.map(([key, field]) => [key, withoutTokens(field)]));
}
