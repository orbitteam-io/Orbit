/**
 * Taking out what a person never sees on a page (ADR 0117), so hidden text can't speak to the model: template
 * elements, `hidden`, `aria-hidden="true"`, and inline styles that hide an element or push it off screen. Only
 * inline styles are read, colors compared as written; a class hidden by a stylesheet would need a CSS engine.
 */

import { readAttributes, readTags } from "./tags";

/** A length or number that is zero whatever its unit: `0`, `-0.0`, `0px`, `00%`. */
const zero = (value: string): boolean => /^[+-]?0*(\.0*)?[a-z%]*$/.test(value) && value.includes("0");

/** A negative pixel offset of a thousand or more. */
const farOff = (value: string): boolean => /^-\d+(\.\d+)?px$/.test(value) && Number.parseFloat(value) <= -1000;

const INVISIBLE_COLOR = /^(transparent|rgba\(.*,0(\.0*)?\)|#[0-9a-f]{6}00|#[0-9a-f]{3}0)$/;

/** Declarations by property, values without `!important` and without spaces; a later one wins. */
function declarations(style: string): (property: string) => string {
  const found = new Map<string, string>();
  for (const part of style.toLowerCase().split(";")) {
    const colon = part.indexOf(":");
    if (colon <= 0) continue;
    const value = part
      .slice(colon + 1)
      .replace(/!important/g, "")
      .replace(/\s+/g, "");
    found.set(part.slice(0, colon).trim(), value);
  }
  return (property) => found.get(property) ?? "";
}

type Read = (property: string) => string;

/** Each way an inline style keeps an element out of sight. */
const HIDING_RULES: ReadonlyArray<(read: Read) => boolean> = [
  (read) => read("display") === "none" || read("visibility") === "hidden",
  (read) => zero(read("opacity")) || zero(read("font-size")),
  (read) => {
    const color = read("color");
    return color !== "" && (color === read("background-color") || color === read("background"));
  },
  (read) => INVISIBLE_COLOR.test(read("color")),
  (read) => /^(absolute|fixed)$/.test(read("position")) && (farOff(read("left")) || farOff(read("top"))),
  (read) => farOff(read("text-indent")),
  (read) => /^rect\(0(px)?,?0(px)?,?0(px)?,?0(px)?\)$/.test(read("clip")) || read("clip-path") === "inset(50%)",
  (read) => /^scale\(0(\.0*)?(,0(\.0*)?)?\)$/.test(read("transform")),
  (read) => /^(hidden|clip)$/.test(read("overflow")) && (zero(read("width")) || zero(read("height"))),
];

const styleHides = (style: string): boolean => {
  const read = declarations(style);
  return HIDING_RULES.some((rule) => rule(read));
};

function isHidden(name: string, raw: string): boolean {
  if (name === "template") return true;
  const attributes = readAttributes(raw);
  if (attributes.has("hidden") || attributes.get("aria-hidden")?.toLowerCase() === "true") return true;
  const style = attributes.get("style");
  return style ? styleHides(style) : false;
}

const EMPTY_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

/**
 * `html` without its hidden elements and everything inside them. Same-name elements nested in a hidden one are
 * counted, so it ends where a browser would end it; one never closed hides the rest of the page.
 */
export function dropHidden(html: string): string {
  const kept: string[] = [];
  let resume = 0;
  let open: { name: string; depth: number } | undefined;
  for (const tag of readTags(html)) {
    const name = tag.name.toLowerCase();
    const empty = EMPTY_ELEMENTS.has(name) || tag.raw.trimEnd().endsWith("/");
    if (open) {
      if (name !== open.name) continue;
      if (tag.closing) open.depth -= 1;
      else if (!empty) open.depth += 1;
      if (open.depth === 0) {
        open = undefined;
        resume = tag.end;
      }
    } else if (!tag.closing && isHidden(name, tag.raw)) {
      kept.push(html.slice(resume, tag.start));
      resume = tag.end;
      if (!empty) open = { name, depth: 1 };
    }
  }
  if (!open) kept.push(html.slice(resume));
  return kept.join("");
}
