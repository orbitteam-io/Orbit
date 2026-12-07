import { decodeEntities, htmlToText } from "@cyryx-orbit/adapters";
import type { SearchResult } from "./names";

// A result's link and snippet are found by index, giving what these patterns would:
//   /class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/
//   /class="result__snippet"[^>]*>([\s\S]*?)<\/a>/
// The patterns themselves read the rest of the block again from each class, `href` and `>` that no `</a>` follows,
// which takes time quadratic in the block's length.
const LINK_CLASS = 'class="result__a"';
const SNIPPET_CLASS = 'class="result__snippet"';
const HREF = 'href="';

/**
 * `text.indexOf(needle, from)` for a caller whose `from` only grows: while `from` hasn't passed a needle's last
 * answer, that answer is given again, so each needle reads the text about once. Any `from` still gets the right
 * answer.
 */
function indexFinder(text: string) {
  const lastByNeedle = new Map<string, { from: number; at: number }>();
  return (needle: string, from: number) => {
    const last = lastByNeedle.get(needle);
    if (last && from >= last.from && (last.at < 0 || from <= last.at)) return last.at;
    const at = text.indexOf(needle, from);
    lastByNeedle.set(needle, { from, at });
    return at;
  };
}

/**
 * The first `class="result__a"` tag that leads somewhere: of its `href="…"` values that aren't empty, the last one a
 * `>` and then a `</a>` follow (the pattern's `[^>]*` gives ground back from the end of the tag), with the HTML from
 * that `>` to the first `</a>` after it.
 */
function resultLink(block: string): { href: string; html: string } | null {
  const find = indexFinder(block);
  let classAt = block.indexOf(LINK_CLASS);
  while (classAt >= 0) {
    const attributes = classAt + LINK_CLASS.length;
    const tagEnd = find(">", attributes);
    // With no `>` after this class, no tag from here on ever ends.
    if (tagEnd < 0) return null;
    const hrefs: number[] = [];
    for (let at = find(HREF, attributes); at >= 0 && at < tagEnd; at = find(HREF, at + 1)) hrefs.push(at);
    for (const at of hrefs.reverse()) {
      const value = at + HREF.length;
      const quote = block.indexOf('"', value);
      if (quote <= value) continue;
      // A closing quote inside the tag is followed by the tag's own `>`; past the tag, by the first `>` after it.
      const valueEnd = quote < tagEnd ? tagEnd : find(">", quote + 1);
      const close = valueEnd < 0 ? -1 : find("</a>", valueEnd + 1);
      if (close >= 0) return { href: block.slice(value, quote), html: block.slice(valueEnd + 1, close) };
    }
    // Any class before this tag's `>` sees these `href`s or fewer and fails the same way: try past the tag.
    classAt = block.indexOf(LINK_CLASS, tagEnd + 1);
  }
  return null;
}

/**
 * The HTML from the first `class="result__snippet"` tag's `>` to the first `</a>` after it. A later class can only
 * find its `>` and `</a>` further on, so when the first finds none, none does.
 */
function resultSnippet(block: string): string | null {
  const classAt = block.indexOf(SNIPPET_CLASS);
  if (classAt < 0) return null;
  const tagEnd = block.indexOf(">", classAt + SNIPPET_CLASS.length);
  if (tagEnd < 0) return null;
  const close = block.indexOf("</a>", tagEnd + 1);
  return close < 0 ? null : block.slice(tagEnd + 1, close);
}

/** The address a result leads to: out of DuckDuckGo's `/l/?uddg=` redirect, made absolute; null for an ad or other. */
function targetOf(href: string): string | null {
  let url = decodeEntities(href);
  const target = /[?&]uddg=([^&]+)/.exec(url)?.[1];
  if (target) url = decodeURIComponent(target);
  if (url.startsWith("//")) url = `https:${url}`;
  return /^https?:\/\//.test(url) && !/duckduckgo\.com\/y\.js/.test(url) ? url : null;
}

/** DuckDuckGo's HTML results: each a `result__a` link, through its redirect, and a `result__snippet`. */
export function parseDuckDuckGoHtml(html: string): SearchResult[] {
  const results: SearchResult[] = [];
  for (const block of html.split(/class="result\s/).slice(1)) {
    const link = resultLink(block);
    if (!link) continue;
    const url = targetOf(link.href);
    if (!url) continue;
    results.push({ title: htmlToText(link.html), url, snippet: htmlToText(resultSnippet(block) ?? "") });
  }
  return results;
}
