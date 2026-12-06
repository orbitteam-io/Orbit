/**
 * The frame's colors at each depth. Every style closes only what it opened (22 for bold and dim, 39 for a color), so
 * styles nest: a link inside a bold line keeps the line bold after it.
 */

import type { Depth } from "./caps";

/**
 * Links, commands and the active marks. In 24-bit color the sky blue #2b74e6 (about 4.4:1 on white, 4.7:1 on black),
 * xterm's 32 (#0087d7) in 256 colors, the theme's own bright blue in 16.
 */
const ACCENT_SGR: Record<Depth, string> = { 24: "38;2;43;116;230", 8: "38;5;32", 4: "94", 1: "" };

/** The "Orbit" badge: white on the agent blue #0063d1 (5.7:1), on any terminal background. */
const BADGE_SGR: Record<Depth, string> = { 24: "48;2;0;99;209;97", 8: "48;5;26;38;5;231", 4: "44;97", 1: "" };

/** An address in prose, without the sentence's punctuation after it, and never one with a `<placeholder>` in it. */
const ADDRESS = /https?:\/\/[^\s<>"]+?(?=[.,:;)"]*(?:\s|$))/g;

export type Paint = (text: string) => string;

export interface Styles {
  bold: Paint;
  dim: Paint;
  accent: Paint;
  green: Paint;
  yellow: Paint;
  red: Paint;
  /** The addresses in a line of prose, in the accent color. */
  links: Paint;
  /** "Orbit" on its badge, plain where there is no color. */
  badge: string;
}

export function stylesFor(depth: Depth): Styles {
  const colored = depth > 1;
  const span =
    (open: string, close: string): Paint =>
    (text) =>
      colored && open !== "" && text !== "" ? `\x1b[${open}m${text}\x1b[${close}m` : text;
  const accent = span(ACCENT_SGR[depth], "39");
  return {
    bold: span("1", "22"),
    dim: span("2", "22"),
    accent,
    green: span("32", "39"),
    yellow: span("33", "39"),
    red: span("31", "39"),
    links: (line) => line.replace(ADDRESS, (address) => accent(address)),
    badge: colored ? `\x1b[${BADGE_SGR[depth]}m Orbit \x1b[0m` : "Orbit",
  };
}
