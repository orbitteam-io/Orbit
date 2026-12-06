/**
 * Characters that change what a person sees without being seen themselves (ADR 0117). Outside text loses the
 * ones that reorder or smuggle text; everything else is left exactly as written, so what an agent reads and
 * writes back stays the same.
 */

/** Embeddings, overrides and isolates: U+202A to U+202E and U+2066 to U+2069. */
const REORDERING = /[\u202A-\u202E\u2066-\u2069]/gu;

/**
 * The tag block, U+E0000 to U+E007F, an invisible copy of ASCII. A subdivision flag (a black flag, tag letters,
 * then the cancel tag) is the one place they mean something, so a whole flag is matched first and kept.
 */
const TAG_RUN = /(\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F})|[\u{E0000}-\u{E007F}]/gu;

const keepFlag = (_whole: string, flag?: string): string => flag ?? "";

/** Outside text without reordering controls and stray tag characters, every other character untouched. */
export function cleanOutside(text: string): string {
  return text.replace(REORDERING, "").replace(TAG_RUN, keepFlag);
}

/** True when `cleanOutside` would take something out of `text`. */
export const hasInvisible = (text: string): boolean => cleanOutside(text) !== text;
