import type { BrandFonts } from "../brand-fonts";
import { escapePdfString, type FaceKey, standardWidth } from "./standard";

/** The letters one embedded font drew: glyph id to the code point it shows (the last one drawn with it). */
export type DrawnGlyphs = Map<number, number>;

/**
 * The fonts of one document: how wide its letters are and how a run of them is written. The brand fonts note every
 * glyph drawn, so the file embeds only those.
 */
export interface Faces {
  /** Thousandths of an em. */
  width(letter: string, face: FaceKey): number;
  /** The text operators for `text` with its left end at (x, baseline). */
  show(text: string, face: FaceKey, size: number, x: number, baseline: number): string;
  readonly brand: { fonts: BrandFonts; drawn: Record<keyof BrandFonts, DrawnGlyphs> } | null;
}

/** Italic is the regular face slanted about 12°. */
const SLANT = "1 0 0.21 1";
const at = (x: number, baseline: number) => `${x.toFixed(2)} ${baseline.toFixed(2)}`;
const brandFace = (face: FaceKey): keyof BrandFonts => (face === "F4" ? "F1" : face);

export const standardFaces = (): Faces => ({
  width: standardWidth,
  show: (text, face, size, x, baseline) =>
    `BT /${face} ${size} Tf ${at(x, baseline)} Td (${escapePdfString(text)}) Tj ET`,
  brand: null,
});

export function brandFaces(fonts: BrandFonts): Faces {
  const drawn = { F1: new Map(), F2: new Map(), F3: new Map() };
  return {
    width(letter, face) {
      const font = fonts[brandFace(face)];
      return (font.advance(font.glyphOf(letter.codePointAt(0) as number)) * 1000) / font.unitsPerEm;
    },
    show(text, face, size, x, baseline) {
      const key = brandFace(face);
      const font = fonts[key];
      let glyphs = "";
      for (const letter of text) {
        // A tab is measured as itself but drawn as a space.
        const code = letter === "\t" ? 32 : (letter.codePointAt(0) as number);
        const glyph = font.glyphOf(code);
        drawn[key].set(glyph, code);
        glyphs += glyph.toString(16).padStart(4, "0");
      }
      const place = face === "F4" ? `${SLANT} ${at(x, baseline)} Tm` : `${at(x, baseline)} Td`;
      return `BT /${key} ${size} Tf ${place} <${glyphs}> Tj ET`;
    },
    brand: { fonts, drawn },
  };
}

/** How wide `text` is at `size` points. */
export function widthOf(faces: Faces, text: string, face: FaceKey, size: number) {
  let thousandths = 0;
  for (const letter of text) thousandths += faces.width(letter, face);
  return (thousandths * size) / 1000;
}
