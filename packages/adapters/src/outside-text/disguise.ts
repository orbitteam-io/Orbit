/**
 * Finding a marker someone tried to disguise (ADR 0117): invisible characters slipped between its letters,
 * compatibility forms, and letters from other scripts that look like Latin ones. The search runs on a folded
 * copy; the replacement lands on the original text, covering the disguise.
 */

/**
 * Not looked at while matching: soft hyphen, the combining grapheme joiner, Hangul fillers, the Mongolian vowel
 * separator, zero-width spaces and joiners, direction marks and controls, word joiners, variation selectors, the
 * byte-order mark and the tag block.
 */
const PASSED_OVER =
  // biome-ignore lint/suspicious/noMisleadingCharacterClass: applied to one code point at a time
  /[\u00AD\u034F\u115F\u1160\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u3164\uFE00-\uFE0F\uFEFF]|[\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/u;

/** Pairs of strings, look-alike first, read into the map below: the shapes NFKC does not fold. */
const LOOKALIKE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  // Cyrillic and Armenian lower case.
  ["асԁеɡһіӏорѕтսԝх", "acdeghilopstuwx"],
  // Greek lower case.
  ["αειορτυ", "aeioptu"],
  // Cyrillic upper case.
  ["АВСЕНІМОРТХ", "ABCEHIMOPTX"],
  // Angle brackets and slashes.
  ["‹〈⟨˂›〉⟩˃∕⁄⧸", "<<<<>>>>///"],
];

const LOOKALIKE = new Map<string, string>();
for (const [shapes, letters] of LOOKALIKE_PAIRS) {
  const from = [...shapes];
  for (const [i, shape] of from.entries()) LOOKALIKE.set(shape, letters.charAt(i));
}

/** The folded text, and for each of its code units the span of the original it came from. */
interface Folded {
  text: string;
  starts: number[];
  ends: number[];
}

function fold(original: string): Folded {
  const pieces: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let offset = 0;
  for (const point of original) {
    const next = offset + point.length;
    if (!PASSED_OVER.test(point)) {
      const plain = LOOKALIKE.get(point) ?? point.normalize("NFKC");
      pieces.push(plain);
      for (let unit = 0; unit < plain.length; unit++) {
        starts.push(offset);
        ends.push(next);
      }
    }
    offset = next;
  }
  return { text: pieces.join(""), starts, ends };
}

/**
 * `text` with each match of the global `pattern` replaced by `replacement`, matched on the folded copy so a
 * disguised marker is found too. A match that starts inside a span already replaced is left alone.
 */
export function replaceDisguised(text: string, pattern: RegExp, replacement: string): string {
  const folded = fold(text);
  const kept: string[] = [];
  let cursor = 0;
  for (const match of folded.text.matchAll(pattern)) {
    const first = match.index;
    const from = folded.starts[first] ?? text.length;
    const to = folded.ends[first + match[0].length - 1] ?? text.length;
    if (from < cursor) continue;
    kept.push(text.slice(cursor, from), replacement);
    cursor = to;
  }
  if (cursor === 0) return text;
  kept.push(text.slice(cursor));
  return kept.join("");
}
