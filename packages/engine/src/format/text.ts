/** Cutting, comparing and listing text. */

const HIGH_SURROGATE_AT_END = /[\uD800-\uDBFF]$/;
const LOW_SURROGATE_AT_START = /^[\uDC00-\uDFFF]/;

/**
 * At most `max` UTF-16 units of `text`, never half of a pair (an emoji) at the end: Postgres refuses jsonb that
 * holds a lone surrogate.
 */
export const cutText = (text: string, max: number) => text.slice(0, max).replace(HIGH_SURROGATE_AT_END, "");

/** `cutText` for text people read: a cut ends in "…", never passing for the whole. */
export const cutMarked = (text: string, max: number) => (text.length > max ? `${cutText(text, max - 1)}…` : text);

/** `cutText` from the end: the last `max` units, never half of a pair at the start. */
export const cutTextEnd = (text: string, max: number) =>
  text.slice(Math.max(0, text.length - max)).replace(LOW_SURROGATE_AT_START, "");

/** A sentence's words as they compare: lower case, no accents, no punctuation or emoji, single spaces. */
export function plainWords(text: string): string {
  const unaccented = text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
  return unaccented.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** "Ana's", for the English the agents read. */
export const possessive = (name: string) => `${name}'s`;

/** "Ana, Bianca and Cosmo", for the English the agents read. */
export function andList(items: string[]): string {
  if (items.length < 2) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** The first `max` items, then how many more ("a, b, +3 more"). */
export function firstOf(items: string[], max: number): string {
  if (items.length <= max) return items.join(", ");
  return `${items.slice(0, max).join(", ")}, +${items.length - max} more`;
}

/**
 * Whether `text` asks something by its punctuation, in any script: `?`, the full-width `？`, the Arabic `؟`, the
 * Spanish `¿`. Greek's `;` is left out: it is also a semicolon.
 */
export const hasQuestionMark = (text: string) => /[?？؟¿]/.test(text);

/** A person's first name, from their whole name. */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";

const WORD_SEGMENTS = new Intl.Segmenter(undefined, { granularity: "word" });

/** How many words `text` has, in any script: Chinese, Japanese or Thai, written without spaces, count theirs too. */
export function wordCount(text: string): number {
  let words = 0;
  for (const segment of WORD_SEGMENTS.segment(text)) if (segment.isWordLike) words++;
  return words;
}

/**
 * `text` without the characters `strip` takes at its ends (`"end"`: only at its end), read by index. Not by a pattern
 * like `/^-+|-+$/g`: titles, names and paths come from people and programs, and such a pattern reads each run that
 * doesn't reach the end again from each of its characters, quadratic in the run's length.
 */
export function trimEdges(text: string, strip: (c: string) => boolean, edges: "both" | "end" = "both"): string {
  let start = 0;
  let end = text.length;
  if (edges === "both") {
    while (start < end && strip(text.charAt(start))) start++;
  }
  while (end > start && strip(text.charAt(end - 1))) end--;
  return text.slice(start, end);
}

/** Levenshtein distance: the fewest one-character insertions, deletions or substitutions from `a` to `b`. */
export function editDistance(a: string, b: string): number {
  // One row of the table at a time: `above` is row i-1, `row` is row i.
  let above = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const replace = (above[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1);
      const remove = (above[j] as number) + 1;
      const insert = (row[j - 1] as number) + 1;
      row.push(Math.min(remove, insert, replace));
    }
    above = row;
  }
  return above[b.length] as number;
}

const XML_ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);

/** The text of XML character data: the five named entities and numeric ones (`&#233;`, `&#xE9;`) decoded. */
export function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (!entity.startsWith("#")) return XML_ENTITIES.get(entity) ?? whole;
    const hex = entity[1] === "x" || entity[1] === "X";
    const code = hex ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** CSV with RFC 4180 quoting. */
export function tableToCsv(columns: string[], rows: string[][]): string {
  const cell = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  return [columns, ...rows].map((row) => row.map(cell).join(",")).join("\r\n");
}
