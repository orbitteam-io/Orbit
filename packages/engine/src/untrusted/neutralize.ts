import { cleanOutside, replaceDisguised } from "@cyryx-orbit/adapters";

/**
 * Every envelope tag the engine has ever written, opening or closing: none may survive inside outside text. The
 * optional slash takes its spaces only after it, since `\s*\/?\s*` would try every split of a long run of spaces.
 */
const ENVELOPE_TAGS =
  /<\s*(?:\/\s*)?(?:external_data|email_content|database_rows|untrusted_data|page_content|thread)\b[^>]*>/gi;

/** Added once to outside text that carried characters hiding or reordering it (bidi overrides, tag characters). */
export const HIDDEN_CHARS_NOTE = "[hidden characters removed]";

/**
 * Outside text made safe to quote: the characters that hide or reorder it go (`cleanOutside`), and every envelope tag,
 * disguised ones too (full-width, split by zero-width characters, look-alike letters: `replaceDisguised`), becomes a
 * plain mark. Nothing else changes, so a file read and written back stays the same.
 */
export function neutralizeUntrusted(text: string): string {
  const visible = cleanOutside(text);
  const safe = replaceDisguised(visible, ENVELOPE_TAGS, "[marker removed]");
  return visible === text ? safe : `${safe}\n${HIDDEN_CHARS_NOTE}`;
}
