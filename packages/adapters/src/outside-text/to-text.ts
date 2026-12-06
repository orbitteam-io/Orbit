/**
 * One converter from HTML to the plain text an agent reads, for web pages, mail and search results alike
 * (ADR 0117).
 */

import { withoutComments, withoutDoctypes, withoutTags, withoutUnreadElements } from "./cuts";
import { decodeEntities } from "./entities";
import { dropHidden } from "./hidden";
import { cleanOutside } from "./invisible";

const LINK = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
const HREF = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const IMAGE_WITH_ALT = /<img\b[^>]*?\balt\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi;

/** A link as "words (address)", the address alone when the words are the address, the words alone when the address leads nowhere. */
function linkText(_whole: string, attributes: string, inner: string): string {
  const href = HREF.exec(attributes);
  const address = decodeEntities((href?.[1] ?? href?.[2] ?? href?.[3] ?? "").trim());
  const words = withoutTags(inner).replace(/\s+/g, " ").trim();
  if (address === "" || address.startsWith("#") || /^(javascript|data):/i.test(address)) return words;
  const shown = address.replace(/^mailto:/i, "");
  const readable = decodeEntities(words);
  return readable === "" || readable === address || readable === shown ? shown : `${words} (${shown})`;
}

function imageText(_whole: string, double?: string, single?: string): string {
  const alt = (double ?? single ?? "").trim();
  return alt === "" ? "" : `[${alt}]`;
}

const BLOCKS =
  "address|article|aside|blockquote|center|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|main|nav|ol|p|pre|section|table|tbody|thead|tfoot|tr|ul";

/** Layout tags turned into the line breaks, bullets and tabs that stand for them, in this order. */
const LAYOUT: ReadonlyArray<readonly [RegExp, string]> = [
  [/<br\s*\/?>/gi, "\n"],
  [/<li\b[^>]*>/gi, "\n- "],
  [/<\/(td|th)\s*>/gi, "\t"],
  [new RegExp(`</?(${BLOCKS})\\b[^>]*>`, "gi"), "\n"],
  [/<\/li\s*>/gi, ""],
];

/** Lines with their runs of blanks squeezed to one space and trimmed, never more than one empty line in a row. */
function tidyLines(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v\r]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * HTML as readable text: no head, style, script, comments or hidden elements; blocks and `<br>` as line breaks,
 * list items as "- ", table cells ending in a tab, images as their alt text in brackets, links as
 * "words (address)". The result is cleaned of invisible characters.
 */
export function htmlToText(html: string): string {
  let text = dropHidden(withoutDoctypes(withoutUnreadElements(withoutComments(html))));
  text = text.replace(LINK, linkText).replace(IMAGE_WITH_ALT, imageText);
  for (const [tag, stand] of LAYOUT) text = text.replace(tag, stand);
  text = decodeEntities(withoutTags(text)).replace(/\u00A0/g, " ");
  return tidyLines(cleanOutside(text));
}
