import { characterMap } from "./cmap";
import { fontReader, tableDirectory } from "./sfnt";
import { subsetFont } from "./subset";

/**
 * As much TrueType as a PDF needs: metrics, the character map, and a subset (outlines only for the glyphs a
 * document uses, the tables a PDF reader ignores left out). Pure TypeScript.
 */
export interface TrueTypeFont {
  name: string;
  unitsPerEm: number;
  ascent: number;
  descent: number;
  capHeight: number;
  bbox: [number, number, number, number];
  /** A character's glyph id (0 when missing). */
  glyphOf(codePoint: number): number;
  /** A glyph's advance width, in font units. */
  advance(gid: number): number;
  /** A font file holding only these glyphs' outlines (plus .notdef and composites' parts). */
  subset(gids: Iterable<number>): Uint8Array;
}

/** Cap height where OS/2 doesn't give it (a version 0 or 1 table): 70% of the ascent. */
const CAP_OF_ASCENT = 0.7;

export function parseTrueType(bytes: Uint8Array, name: string): TrueTypeFont {
  const read = fontReader(bytes);
  const tables = tableDirectory(read);
  const required = (tag: string) => {
    const spot = tables.get(tag);
    if (!spot) throw new Error(`font ${name}: no ${tag} table`);
    return spot;
  };
  const head = required("head");
  const unitsPerEm = read.u16(head.offset + 18);
  const bbox: [number, number, number, number] = [36, 38, 40, 42].map((at) => read.i16(head.offset + at)) as never;
  const longLoca = read.i16(head.offset + 50) === 1;
  const hhea = required("hhea");
  const ascent = read.i16(hhea.offset + 4);
  const descent = read.i16(hhea.offset + 6);
  const metrics = read.u16(hhea.offset + 34);
  const glyphs = read.u16(required("maxp").offset + 4);
  const os2 = tables.get("OS/2");
  const capHeight = os2 && os2.length >= 90 ? read.i16(os2.offset + 88) : Math.round(ascent * CAP_OF_ASCENT);
  const hmtx = required("hmtx");
  // Past the last long metric every glyph has the last advance.
  const advance = (gid: number) => read.u16(hmtx.offset + Math.min(gid, metrics - 1) * 4);
  const glyphOf = characterMap(read, tables.get("cmap"));
  const loca = required("loca");
  const glyf = required("glyf");
  const outline = (glyph: number): [number, number] =>
    longLoca
      ? [read.u32(loca.offset + glyph * 4), read.u32(loca.offset + glyph * 4 + 4)]
      : [read.u16(loca.offset + glyph * 2) * 2, read.u16(loca.offset + glyph * 2 + 2) * 2];
  const subset = (used: Iterable<number>) => subsetFont({ read, tables, head, glyf, glyphs, outline }, used);
  return { name, unitsPerEm, ascent, descent, capHeight, bbox, glyphOf, advance, subset };
}
