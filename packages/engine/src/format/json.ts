import { cutText } from "./text";

/** A parsed JSON value holding a number that `JSON.stringify` would not write back as it was read. */
function changesNumbers(value: unknown): boolean {
  if (typeof value === "number")
    return !Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value));
  return typeof value === "object" && value !== null && Object.values(value).some(changesNumbers);
}

/**
 * A JSON object or array as compact JSON within `max` characters, its longest strings shortened first (each cut one
 * ends in "…"): every key, number and short value stays, where a cut at the end drops whole fields. Null when the text
 * isn't one, when even its keys alone don't fit, or when written again it would say another number (an id past 2^53).
 */
export function shortenJson(text: string, max: number): string | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || changesNumbers(value)) return null;
  const withStringsUpTo = (cap: number) =>
    JSON.stringify(value, (_key, item) =>
      typeof item === "string" && item.length > cap ? `${cutText(item, cap)}…` : item,
    );
  if (withStringsUpTo(0).length > max) return null;
  // The longest cap that still fits: a binary search between nothing and the whole text's length.
  let fits = 0;
  let tooLong = text.length + 1;
  while (tooLong - fits > 1) {
    const cap = Math.floor((fits + tooLong) / 2);
    if (withStringsUpTo(cap).length <= max) fits = cap;
    else tooLong = cap;
  }
  return withStringsUpTo(fits);
}
