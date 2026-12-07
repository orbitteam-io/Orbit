import { type Faces, widthOf } from "./faces";
import { type Run, wrap } from "./lines";

/** A4 in points, with its margin. */
export const PAGE = { width: 595.28, height: 841.89, margin: 56 };
export const CONTENT_WIDTH = PAGE.width - 2 * PAGE.margin;
const TOP = PAGE.height - PAGE.margin;
/** How far left of a list item's text its bullet or number starts. */
const MARKER_OUTDENT = 14;

const point = (value: number) => value.toFixed(2);

/** The pages' drawing operators, written top down; `y` is where the next thing goes. */
export class Pages {
  readonly pages: string[][] = [[]];
  y = TOP;

  constructor(readonly faces: Faces) {}

  private draw(op: string) {
    (this.pages.at(-1) as string[]).push(op);
  }

  /** Starts a new page when `height` no longer fits above the bottom margin. */
  ensure(height: number) {
    if (this.y - height < PAGE.margin) {
      this.pages.push([]);
      this.y = TOP;
    }
  }

  text(runs: Run[], x: number, baseline: number, size: number) {
    let left = x;
    for (const run of runs) {
      if (!run.text) continue;
      this.draw(this.faces.show(run.text, run.font, size, left, baseline));
      left += widthOf(this.faces, run.text, run.font, size);
    }
  }

  /** A gray box, filled or outlined. */
  rect(x: number, y: number, width: number, height: number, gray: number, fill: boolean) {
    const box = `${point(x)} ${point(y)} ${point(width)} ${point(height)} re`;
    this.draw(fill ? `${gray} g ${box} f 0 g 0 G` : `${gray} G ${box} S 0 g 0 G`);
  }

  line(x1: number, y1: number, x2: number, y2: number, gray: number) {
    this.draw(`${gray} G 0.6 w ${point(x1)} ${point(y1)} m ${point(x2)} ${point(y2)} l S 0 G`);
  }

  /** Wrapped runs, line under line from `y` down; `before` is a list marker in the margin of the first line. */
  paragraph(runs: Run[], options: { size: number; leading: number; indent?: number; width?: number; before?: string }) {
    const indent = options.indent ?? 0;
    const lines = wrap(this.faces, runs, options.size, options.width ?? CONTENT_WIDTH - indent);
    lines.forEach((line, n) => {
      this.ensure(options.leading);
      this.y -= options.leading;
      if (n === 0 && options.before) {
        this.text([{ text: options.before, font: "F1" }], PAGE.margin + indent - MARKER_OUTDENT, this.y, options.size);
      }
      this.text(line, PAGE.margin + indent, this.y, options.size);
    });
  }
}
