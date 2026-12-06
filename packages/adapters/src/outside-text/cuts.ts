/**
 * Removing comments, unread elements, doctypes and leftover tags by position. Each does what a simple pattern
 * would (`/<!--[\s\S]*?-->/g`, `/<!doctype[^>]*>/gi`, `/<[^>]*>/g`, an element from its tag to its closing tag),
 * without reading the rest of the page again from every opening that nothing closes.
 */

/**
 * Cuts spans out of `text`. `open(from)` finds the next span's start at or after `from` (or -1); `close(start)`
 * gives where that span ends, one past its last character, or -1 when nothing closes it. A span that nothing
 * closes stops the cutting: no later opening could be closed either.
 */
function cutSpans(text: string, open: (from: number) => number, close: (start: number) => number): string {
  const kept: string[] = [];
  let resume = 0;
  for (let start = open(0); start >= 0; start = open(resume)) {
    const end = close(start);
    if (end < 0) break;
    kept.push(text.slice(resume, start));
    resume = end;
  }
  kept.push(text.slice(resume));
  return kept.join("");
}

/** End of the first `needle` found from `from`, or -1. */
const endOf = (text: string, needle: string, from: number): number => {
  const at = text.indexOf(needle, from);
  return at < 0 ? -1 : at + needle.length;
};

export const withoutComments = (html: string): string =>
  cutSpans(
    html,
    (from) => html.indexOf("<!--", from),
    (start) => endOf(html, "-->", start + 4),
  );

export const withoutTags = (html: string): string =>
  cutSpans(
    html,
    (from) => html.indexOf("<", from),
    (start) => endOf(html, ">", start + 1),
  );

/** `doctype` at `at` with its ASCII letters in either case. */
function doctypeAt(text: string, at: number): boolean {
  return text.length >= at + 7 && text.slice(at, at + 7).replace(/[A-Z]/g, (c) => c.toLowerCase()) === "doctype";
}

export const withoutDoctypes = (html: string): string =>
  cutSpans(
    html,
    (from) => {
      let at = html.indexOf("<!", from);
      while (at >= 0 && !doctypeAt(html, at + 2)) at = html.indexOf("<!", at + 2);
      return at;
    },
    (start) => endOf(html, ">", start + 9),
  );

/** Elements whose content is never read as text. */
const UNREAD = ["head", "style", "script", "title", "noscript"] as const;

/** `name` (lower case) at `at`, matching ASCII capitals too. */
function nameAt(text: string, at: number, name: string): boolean {
  return (
    at + name.length <= text.length &&
    text.slice(at, at + name.length).replace(/[A-Z]/g, (c) => c.toLowerCase()) === name
  );
}

const spaceChar = (ch: string): boolean => /\s/.test(ch);
const wordChar = (ch: string): boolean => /\w/.test(ch);

/**
 * `html` without head, style, script, title and noscript elements: from `<script` (any case, not followed by a
 * letter, digit or `_`) through its tag's `>` to the first `</script>` after it, spaces allowed before that `>`.
 * One never closed stays. Searches remember where they stopped, so the page is read a few times at most.
 */
export function withoutUnreadElements(html: string): string {
  // The first `>` at or after a position, remembered while the next query falls in the same stretch.
  let gtQueried = Number.POSITIVE_INFINITY;
  let gtFound = -1;
  const greaterFrom = (from: number): number => {
    if (from < gtQueried || (gtFound >= 0 && from > gtFound)) {
      gtQueried = from;
      gtFound = html.indexOf(">", from);
    }
    return gtFound;
  };

  // For each name, the last search for its closing tag: where it began, where it found `</`, where the tag ended.
  const closingSearches = new Map<string, { from: number; at: number; end: number }>();
  const closingEnd = (name: string, from: number): number => {
    const last = closingSearches.get(name);
    if (last && from >= last.from && (last.at < 0 || from <= last.at)) return last.end;
    let end = -1;
    let at = html.indexOf("</", from);
    while (at >= 0) {
      if (nameAt(html, at + 2, name)) {
        let after = at + 2 + name.length;
        while (after < html.length && spaceChar(html.charAt(after))) after++;
        if (html.charAt(after) === ">") {
          end = after + 1;
          break;
        }
      }
      at = html.indexOf("</", at + 1);
    }
    closingSearches.set(name, { from, at, end });
    return end;
  };

  const kept: string[] = [];
  let resume = 0;
  let at = html.indexOf("<");
  while (at >= 0) {
    const name = UNREAD.find((candidate) => nameAt(html, at + 1, candidate));
    if (name !== undefined) {
      const afterName = at + 1 + name.length;
      if (!wordChar(html.charAt(afterName))) {
        const tagEnd = greaterFrom(afterName);
        if (tagEnd < 0) break;
        const end = closingEnd(name, tagEnd + 1);
        if (end >= 0) {
          kept.push(html.slice(resume, at));
          resume = end;
          at = html.indexOf("<", end);
          continue;
        }
      }
    }
    at = html.indexOf("<", at + 1);
  }
  kept.push(html.slice(resume));
  return kept.join("");
}
