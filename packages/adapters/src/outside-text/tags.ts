/**
 * Reading a page's tags by position, in one pass, as `/<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g`
 * would find them. That pattern starts over from every `<` nothing closes, which makes it quadratic on
 * outside pages; the table below makes each lookup constant.
 */

import { decodeEntities } from "./entities";

export interface Tag {
  /** Where the `<` is. */
  start: number;
  /** One past the closing `>`. */
  end: number;
  closing: boolean;
  name: string;
  /** The text between the name and the `>`. */
  raw: string;
}

const Code = { DoubleQuote: 34, SingleQuote: 39, Slash: 47, Greater: 62 } as const;

const letter = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const digit = (c: number): boolean => c >= 48 && c <= 57;
/** What may follow a tag name's first letter: `[\w:-]`. */
const nameChar = (c: number): boolean => letter(c) || digit(c) || c === 95 || c === 58 || c === 45;

/**
 * For each position, the `>` that ends attributes read from there (quoted values skipped whole, `>` inside them
 * included), or -1 when a quote is left open or the page ends first. Built backwards, so each cell reads the one
 * after it or the one after its closing quote.
 */
function closers(html: string): Int32Array {
  const size = html.length;
  const table = new Int32Array(size + 1);
  table[size] = -1;
  let doubleAhead = -1;
  let singleAhead = -1;
  for (let at = size - 1; at >= 0; at--) {
    const c = html.charCodeAt(at);
    if (c === Code.Greater) {
      table[at] = at;
    } else if (c === Code.DoubleQuote) {
      table[at] = doubleAhead < 0 ? -1 : (table[doubleAhead + 1] ?? -1);
      doubleAhead = at;
    } else if (c === Code.SingleQuote) {
      table[at] = singleAhead < 0 ? -1 : (table[singleAhead + 1] ?? -1);
      singleAhead = at;
    } else {
      table[at] = table[at + 1] ?? -1;
    }
  }
  return table;
}

/**
 * Every tag of the page in order. A name is tried only at its longest: if that reading finds no `>`, a shorter
 * name would read the rest as attributes and reach the same dead end.
 */
export function* readTags(html: string): Generator<Tag> {
  let table: Int32Array | null = null;
  let at = html.indexOf("<");
  while (at >= 0) {
    const closing = html.charCodeAt(at + 1) === Code.Slash;
    const first = closing ? at + 2 : at + 1;
    let next = at + 1;
    if (letter(html.charCodeAt(first))) {
      let past = first + 1;
      while (nameChar(html.charCodeAt(past))) past++;
      table ??= closers(html);
      const gt = table[past] ?? -1;
      if (gt >= 0) {
        yield { start: at, end: gt + 1, closing, name: html.slice(first, past), raw: html.slice(past, gt) };
        next = gt + 1;
      }
    }
    at = html.indexOf("<", next);
  }
}

const ATTRIBUTE = /([^\s=/"'>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

/** A tag's attributes by lower-case name, the first of a repeated name winning, values decoded. */
export function readAttributes(raw: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [, rawName = "", double, single, bare] of raw.matchAll(ATTRIBUTE)) {
    const name = rawName.toLowerCase();
    if (name === "" || found.has(name)) continue;
    found.set(name, decodeEntities(double ?? single ?? bare ?? ""));
  }
  return found;
}
