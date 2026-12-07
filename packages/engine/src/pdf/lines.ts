import { type Faces, widthOf } from "./faces";
import type { FaceKey } from "./standard";

/** Text in one face. */
export interface Run {
  text: string;
  font: FaceKey;
}

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_|\[[^\]]+\]\([^)]+\))/g;
const LINK = /^\[([^\]]+)\]\(([^)]+)\)$/;

/** One inline mark as a run: **bold**, `code`, a [link](address) written out, *italic* or _italic_. */
function markRun(mark: string, base: FaceKey): Run {
  if (mark.startsWith("**")) return { text: mark.slice(2, -2), font: "F2" };
  if (mark.startsWith("`")) return { text: mark.slice(1, -1), font: "F3" };
  if (mark.startsWith("[")) {
    const link = LINK.exec(mark);
    return { text: link ? `${link[1]} (${link[2]})` : mark, font: base };
  }
  return { text: mark.slice(1, -1), font: "F4" };
}

/** Inline Markdown as runs, the plain text between marks in `base`. */
export function inlineRuns(text: string, base: FaceKey = "F1"): Run[] {
  const runs: Run[] = [];
  let plainFrom = 0;
  for (const found of text.matchAll(INLINE)) {
    const start = found.index ?? 0;
    if (start > plainFrom) runs.push({ text: text.slice(plainFrom, start), font: base });
    runs.push(markRun(found[0], base));
    plainFrom = start + found[0].length;
  }
  if (plainFrom < text.length) runs.push({ text: text.slice(plainFrom), font: base });
  return runs;
}

interface Word {
  text: string;
  font: FaceKey;
  /** Space follows it. */
  spaced: boolean;
}

/** The runs' words; spaces only mark the word before them (leading space is dropped). */
function wordsOf(runs: Run[]): Word[] {
  const words: Word[] = [];
  for (const run of runs) {
    for (const piece of run.text.split(/(\s+)/)) {
      if (piece === "") continue;
      if (/^\s+$/.test(piece)) {
        const before = words.at(-1);
        if (before) before.spaced = true;
      } else words.push({ text: piece, font: run.font, spaced: false });
    }
  }
  return words;
}

/**
 * Lines of runs no wider than `width`, broken between words; a word wider than a line is cut where it fills one.
 * Never empty: no words is one empty line.
 */
export function wrap(faces: Faces, runs: Run[], size: number, width: number): Run[][] {
  const lines: Run[][] = [];
  let line: Run[] = [];
  let filled = 0;
  const add = (text: string, font: FaceKey) => {
    const last = line.at(-1);
    if (last && last.font === font) last.text += text;
    else line.push({ text, font });
  };
  const breakLine = () => {
    lines.push(line);
    line = [];
    filled = 0;
  };
  const words = wordsOf(runs);
  words.forEach((word, n) => {
    let rest = word.text;
    let restWidth = widthOf(faces, rest, word.font, size);
    if (filled > 0 && filled + restWidth > width) breakLine();
    // Stops on an empty rest: under a width below 0 not even one letter fits, and the cutting would never end.
    while (rest && restWidth > width) {
      let cut = rest.length;
      while (cut > 1 && widthOf(faces, rest.slice(0, cut), word.font, size) > width - filled) cut--;
      add(rest.slice(0, cut), word.font);
      breakLine();
      rest = rest.slice(cut);
      restWidth = widthOf(faces, rest, word.font, size);
    }
    add(rest, word.font);
    filled += restWidth;
    if (word.spaced && n < words.length - 1) {
      add(" ", word.font);
      filled += widthOf(faces, " ", word.font, size);
    }
  });
  if (line.length > 0) lines.push(line);
  return lines.length > 0 ? lines : [[]];
}
