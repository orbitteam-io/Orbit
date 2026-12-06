/**
 * The logo in a terminal: the Orbit mark beside the word "orbit", drawn in half blocks so each character holds two
 * pixels, one above the other.
 */

import type { Depth } from "./caps";

/**
 * The mark on a 12×12 grid: the planet in warm grays (0 to 4, darkest first, readable on light and dark terminals), its
 * ring crossing in front of it and its satellite in the signal red (w), and . for empty. packages/ui/test/logo-mark.test.ts
 * holds it to the official mark's shape.
 */
export const LOGO_MARK = [
  "............",
  "..........ww",
  "...3333...ww",
  "..333333.w..",
  ".333333ww...",
  ".3333www3...",
  ".33www333...",
  "wwww33333...",
  "ww333333....",
  "...3333.....",
  "............",
  "............",
];

/** "orbit" in pixels beside the mark, at its height: x-height 6, strokes one pixel wide. */
const WORDMARK = [
  ".......................",
  "...........#.....#..#..",
  "...........#........#..",
  ".###..#.##.####..#.####",
  "#...#.##...#...#.#..#..",
  "#...#.#....#...#.#..#..",
  "#...#.#....#...#.#..#..",
  "#...#.#....#...#.#..#..",
  ".###..#....####..#...##",
  ".......................",
  ".......................",
  ".......................",
];

/** The columns the logo takes, its two-column margin included. */
export const LOGO_WIDTH = 63;

/** A pixel's tone: -1 empty, 0 to 4 the planet's grays, 5 the ring's red. */
type Tone = number;
const EMPTY: Tone = -1;
const RED: Tone = 5;

const toneOfMark = (pixel: string): Tone => {
  if (pixel === ".") return EMPTY;
  if (pixel === "w") return RED;
  return Number(pixel);
};
const toneOfWord = (pixel: string): Tone => (pixel === "#" ? 0 : EMPTY);

/** Each tone in 24-bit, in 256 colors, and as one of the 16 theme colors (gray for the planet, bright red for the ring). */
const TONES: readonly { rgb: string; x256: number; x16: number }[] = [
  { rgb: "60;57;53", x256: 237, x16: 8 },
  { rgb: "84;80;75", x256: 240, x16: 8 },
  { rgb: "110;105;98", x256: 242, x16: 8 },
  { rgb: "138;133;124", x256: 245, x16: 8 },
  { rgb: "168;162;152", x256: 248, x16: 7 },
  { rgb: "229;50;45", x256: 160, x16: 9 },
];

/** The SGR parameters that paint `tone` as text (foreground) or behind it (background). */
function toneCode(depth: Depth, tone: Tone, ground: "fg" | "bg"): string {
  const layer = ground === "fg" ? 38 : 48;
  const entry = TONES[tone];
  if (depth === 24) return `${layer};2;${entry?.rgb}`;
  if (depth === 8) return `${layer};5;${entry?.x256}`;
  const color = entry?.x16 ?? 4;
  const base = ground === "fg" ? 30 : 40;
  return String(color < 8 ? base + color : base + 60 + (color - 8));
}

/** One character holding pixel `upper` above pixel `lower`. Without color, every pixel is the same ink. */
function cell(depth: Depth, upper: Tone, lower: Tone): string {
  const hasUpper = upper !== EMPTY;
  const hasLower = lower !== EMPTY;
  if (depth === 1) {
    if (hasUpper && hasLower) return "█";
    if (hasUpper) return "▀";
    return hasLower ? "▄" : " ";
  }
  if (!hasUpper && !hasLower) return " ";
  if (!hasLower) return `\x1b[0;${toneCode(depth, upper, "fg")}m▀`;
  if (!hasUpper) return `\x1b[0;${toneCode(depth, lower, "fg")}m▄`;
  const top = toneCode(depth, upper, "fg");
  if (top === toneCode(depth, lower, "fg")) return `\x1b[0;${top}m█`;
  return `\x1b[0;${top};${toneCode(depth, lower, "bg")}m▀`;
}

/** A pair of pixel rows as one line of characters. */
function pairRow(depth: Depth, upper: string, lower: string, tone: (pixel: string) => Tone): string {
  let line = "";
  for (let x = 0; x < upper.length; x += 1) line += cell(depth, tone(upper[x] ?? "."), tone(lower[x] ?? "."));
  return line;
}

/** The logo's six lines: the mark in color (one ink without color), the word always in one ink. */
export function logoLines(depth: Depth): string[] {
  const closeColor = depth === 1 ? "" : "\x1b[0m";
  const out: string[] = [];
  for (let y = 0; y < LOGO_MARK.length; y += 2) {
    const mark = pairRow(depth, LOGO_MARK[y] ?? "", LOGO_MARK[y + 1] ?? "", toneOfMark);
    const word = pairRow(1, WORDMARK[y] ?? "", WORDMARK[y + 1] ?? "", toneOfWord).trimEnd();
    out.push(word === "" ? `  ${mark}${closeColor}` : `  ${mark}${closeColor}   ${word}`);
  }
  return out;
}
