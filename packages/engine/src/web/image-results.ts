import { decodeEntities, htmlToText } from "@cyryx-orbit/adapters";
import type { ImageSearchResult } from "./names";

/** `value` as a record when it is a plain object, else an empty one. */
export const recordOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
/** `value` when it is a string, else "". */
export const stringOf = (value: unknown) => (typeof value === "string" ? value : "");
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** A positive number, given as a number or as text, rounded; null for anything else. */
function positive(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/** An address made whole (`//host` becomes https, a relative one is read against `base`), or "" when it can't be. */
function addressOf(value: unknown, base?: string): string {
  const raw = stringOf(value).trim();
  if (raw === "") return "";
  try {
    return new URL(raw.startsWith("//") ? `https:${raw}` : raw, base).toString();
  } catch {
    return "";
  }
}

// A search service's answer is read by index here: a pattern that reads the rest of the text again from each `<`
// left open, or from each digit of a long number, takes time quadratic in its length.

/** HTML with each tag, from a `<` to the first `>` after it, turned into a space; a `<` that never closes stays. */
function tagsAsSpaces(html: string): string {
  let out = "";
  let from = 0;
  for (let open = html.indexOf("<"); open >= 0; open = html.indexOf("<", from)) {
    const close = html.indexOf(">", open + 1);
    if (close < 0) break;
    out += `${html.slice(from, open)} `;
    from = close + 1;
  }
  return out + html.slice(from);
}

const isDigit = (letter: string) => letter >= "0" && letter <= "9";
const isSpace = (letter: string) => /\s/.test(letter);

/** A size written "W x H" or "W×H", with or without spaces: the first two numbers with an `x` between them. */
function sizeOf(value: string): [string, string] | null {
  let at = 0;
  while (at < value.length) {
    if (!isDigit(value.charAt(at))) {
      at++;
      continue;
    }
    let widthEnd = at;
    while (isDigit(value.charAt(widthEnd))) widthEnd++;
    let next = widthEnd;
    while (isSpace(value.charAt(next))) next++;
    if (value.charAt(next) === "x" || value.charAt(next) === "×") {
      next++;
      while (isSpace(value.charAt(next))) next++;
      let heightEnd = next;
      while (isDigit(value.charAt(heightEnd))) heightEnd++;
      if (heightEnd > next) return [value.slice(at, widthEnd), value.slice(next, heightEnd)];
    }
    at = widthEnd;
  }
  return null;
}

/** Brave's image results: the picture at `properties.url`, its page at `url`, and a thumbnail of Brave's own. */
export function parseBraveImages(data: Record<string, unknown>): ImageSearchResult[] {
  return listOf(data.results).map((raw) => {
    const found = recordOf(raw);
    const properties = recordOf(found.properties);
    const source = stringOf(found.source);
    return {
      title: htmlToText(stringOf(found.title)),
      url: addressOf(properties.url),
      thumbnail: addressOf(recordOf(found.thumbnail).src) || null,
      width: positive(properties.width),
      height: positive(properties.height),
      page: addressOf(found.url) || null,
      credit: source ? htmlToText(source) : null,
    };
  });
}

/** SearXNG's image results: `img_src`, `thumbnail_src` (perhaps through its own proxy) and `resolution` as "W x H". */
export function parseSearxngImages(data: Record<string, unknown>, base: string): ImageSearchResult[] {
  return listOf(data.results).map((raw) => {
    const found = recordOf(raw);
    const size = sizeOf(stringOf(found.resolution));
    const source = stringOf(found.source) || stringOf(found.engine);
    return {
      title: htmlToText(stringOf(found.title)),
      url: addressOf(found.img_src, base),
      thumbnail: addressOf(found.thumbnail_src, base) || null,
      width: positive(size?.[0]),
      height: positive(size?.[1]),
      page: addressOf(found.url) || null,
      credit: source ? htmlToText(source) : null,
    };
  });
}

/** The picture types a Commons file is taken in. */
const COMMONS_PICTURE = /^image\/(?:jpeg|png|webp|gif|svg\+xml)$/;

/** Wikimedia Commons' files (`formatversion=2`), pictures alone, in the search's order, with author and license. */
export function parseCommonsImages(data: Record<string, unknown>): ImageSearchResult[] {
  const pages = listOf(recordOf(data.query).pages).map(recordOf);
  pages.sort((a, b) => (positive(a.index) ?? 0) - (positive(b.index) ?? 0));
  const results: ImageSearchResult[] = [];
  for (const page of pages) {
    const info = recordOf(Array.isArray(page.imageinfo) ? page.imageinfo[0] : undefined);
    if (!COMMONS_PICTURE.test(stringOf(info.mime))) continue;
    const metadata = recordOf(info.extmetadata);
    // Its fields are HTML (an author's name inside a link, say): only their words are kept.
    const field = (name: string) =>
      decodeEntities(tagsAsSpaces(stringOf(recordOf(metadata[name]).value)))
        .replace(/\s+/g, " ")
        .trim();
    const picture = addressOf(info.thumburl) || addressOf(info.url);
    const fileName = stringOf(page.title)
      .replace(/^File:/, "")
      .replace(/\.[a-z0-9]{2,5}$/i, "");
    const author = field("Artist");
    const credit = [author && `by ${author.slice(0, 120)}`, field("LicenseShortName"), "Wikimedia Commons"];
    results.push({
      title: field("ObjectName") || fileName,
      url: picture,
      thumbnail: picture.replace(/\/\d+px-([^/]+)$/, "/330px-$1"),
      width: positive(info.thumbwidth) ?? positive(info.width),
      height: positive(info.thumbheight) ?? positive(info.height),
      page: addressOf(info.descriptionurl) || null,
      credit: credit.filter(Boolean).join(", "),
    });
  }
  return results;
}
