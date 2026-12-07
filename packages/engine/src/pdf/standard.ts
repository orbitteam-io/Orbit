/**
 * The PDF's standard fonts (Helvetica, its bold and oblique, Courier), which every reader has: their widths and the
 * WinAnsi bytes they draw, which hold Portuguese; anything else draws as "?".
 */

/** Advance widths, in thousandths of an em, of ASCII 32 to 126 (the fonts' published metrics). */
export const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
  556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
  260, 334, 584,
];
export const HELVETICA_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611,
  556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389,
  280, 389, 584,
];

/** Every Courier letter is this wide. */
const MONO_WIDTH = 600;
/** A letter the tables don't hold. */
const OTHER_WIDTH = 556;
const EM_DASH_WIDTH = 1000;

/** The face a run is drawn in: text, bold, code, italic. */
export type FaceKey = "F1" | "F2" | "F3" | "F4";

/** How wide a letter is in a standard face, in thousandths of an em; an accented letter is as wide as its base. */
export function standardWidth(letter: string, face: FaceKey): number {
  if (face === "F3") return MONO_WIDTH;
  const code = letter.normalize("NFD").charCodeAt(0);
  if (code >= 32 && code <= 126) return (face === "F2" ? HELVETICA_BOLD : HELVETICA)[code - 32] ?? OTHER_WIDTH;
  return letter === "—" ? EM_DASH_WIDTH : OTHER_WIDTH;
}

/** WinAnsi's bytes for letters past Latin-1's printable range. */
const WIN_ANSI_HIGH = new Map([
  ["€", 0x80],
  ["‚", 0x82],
  ["„", 0x84],
  ["…", 0x85],
  ["‘", 0x91],
  ["’", 0x92],
  ["“", 0x93],
  ["”", 0x94],
  ["•", 0x95],
  ["–", 0x96],
  ["—", 0x97],
  ["™", 0x99],
]);
const QUESTION_MARK = 63;
const SPACE = 32;

function winAnsiBytes(text: string): number[] {
  const bytes: number[] = [];
  for (const letter of text) {
    const code = letter.codePointAt(0) as number;
    const printable = (code >= 32 && code <= 126) || (code >= 160 && code <= 255);
    if (printable) bytes.push(code);
    else if (WIN_ANSI_HIGH.has(letter)) bytes.push(WIN_ANSI_HIGH.get(letter) as number);
    else if (letter === "\t") bytes.push(SPACE, SPACE);
    else bytes.push(QUESTION_MARK);
  }
  return bytes;
}

/** Text as a PDF literal string's inside: WinAnsi bytes, with the backslash and parentheses escaped. */
export function escapePdfString(text: string) {
  return String.fromCharCode(...winAnsiBytes(text)).replace(/[\\()]/g, (mark) => `\\${mark}`);
}
