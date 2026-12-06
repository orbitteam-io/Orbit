/** Addresses as the outbound checks compare them. */

/** An address in the form `seen` compares: https, lower-case host, no fragment, no trailing slashes; null when it isn't http(s). */
export function normalizeUrl(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(parsed.protocol)) return null;
  parsed.hash = "";
  parsed.protocol = "https:";
  // Anchored at the run's first slash: unanchored, each slash of a long run inside the address would read to its end.
  return parsed.toString().replace(/(?<!\/)\/+$/, "");
}

const ADDRESS_IN_TEXT = /https?:\/\/[^\s<>"'`]+/gi;
const CLOSING_PUNCTUATION = new Set(".,;:!?)]}*");

/** Every http(s) address written in `text`, normalized, without the punctuation that ends a sentence around it. */
export function urlsIn(text: string): string[] {
  const found: string[] = [];
  for (const [written] of text.matchAll(ADDRESS_IN_TEXT)) {
    // Walked back by hand: `/[…]+$/` is quadratic on a long run of punctuation that isn't at the end.
    let end = written.length;
    while (end > 0 && CLOSING_PUNCTUATION.has(written.charAt(end - 1))) end--;
    const normal = normalizeUrl(written.slice(0, end));
    if (normal) found.push(normal);
  }
  return found;
}

/** Spacing collapsed and case folded, so query text and private text compare. */
export const foldText = (text: string): string => text.replace(/\s+/g, " ").toLowerCase();

/** A query value decoded, `+` read as a space; left as written when it isn't valid percent-encoding. */
export function decodeQuery(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    return text;
  }
}
