/** The frame's marks: drawn in Unicode where the font has them, else in ASCII. */

export interface Glyphs {
  /** The frame: its top, the line down its left, its bottom. */
  start: string;
  bar: string;
  end: string;
  /** A step done, a question waiting, something to read. */
  done: string;
  ask: string;
  info: string;
  /** The chosen option and the others. */
  on: string;
  off: string;
  /** Left out, not what was hoped, failed. */
  skip: string;
  warn: string;
  fail: string;
  /** A wait's turning frames. */
  spin: readonly string[];
  bullet: string;
  /** What a secret is typed as. */
  mask: string;
  /** What stands for text cut off. */
  more: string;
}

export const UNICODE_GLYPHS: Glyphs = {
  start: "┌",
  bar: "│",
  end: "└",
  done: "◇",
  ask: "◆",
  info: "●",
  on: "●",
  off: "○",
  skip: "○",
  warn: "▲",
  fail: "■",
  spin: ["◒", "◐", "◓", "◑"],
  bullet: "·",
  mask: "▪",
  more: "…",
};

export const ASCII_GLYPHS: Glyphs = {
  start: "+",
  bar: "|",
  end: "+",
  done: "o",
  ask: "?",
  info: "*",
  on: ">",
  off: " ",
  skip: "-",
  warn: "!",
  fail: "x",
  spin: ["-", "\\", "|", "/"],
  bullet: "-",
  mask: "*",
  more: "...",
};
