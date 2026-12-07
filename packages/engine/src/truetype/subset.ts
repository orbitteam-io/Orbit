import { assembleFont, type FontReader, type TableSpot, wordAligned } from "./sfnt";

/** Composite glyph flags (the `glyf` table). */
const ARGS_ARE_WORDS = 0x0001;
const HAS_SCALE = 0x0008;
const MORE_COMPONENTS = 0x0020;
const HAS_XY_SCALE = 0x0040;
const HAS_TWO_BY_TWO = 0x0080;

/** The tables a PDF reader may use, the rest dropped. */
const KEPT_TABLES = ["OS/2", "cvt ", "fpgm", "glyf", "head", "hhea", "hmtx", "loca", "maxp", "name", "post", "prep"];

export interface GlyphSource {
  read: FontReader;
  tables: Map<string, TableSpot>;
  head: TableSpot;
  glyf: TableSpot;
  glyphs: number;
  /** Where a glyph's outline starts and ends in `glyf`. */
  outline: (glyph: number) => [number, number];
}

/** The parts a composite glyph is drawn from. */
function componentsOf(read: FontReader, at: number): number[] {
  const parts: number[] = [];
  let cursor = at + 10;
  let flags: number;
  do {
    flags = read.u16(cursor);
    parts.push(read.u16(cursor + 2));
    cursor += 4 + (flags & ARGS_ARE_WORDS ? 4 : 2);
    if (flags & HAS_SCALE) cursor += 2;
    else if (flags & HAS_XY_SCALE) cursor += 4;
    else if (flags & HAS_TWO_BY_TWO) cursor += 8;
  } while (flags & MORE_COMPONENTS);
  return parts;
}

/** The glyphs kept: .notdef, those asked for (that exist), and every part of a composite among them. */
function keptGlyphs(source: GlyphSource, used: Iterable<number>): Set<number> {
  const kept = new Set<number>([0]);
  const pending = [...used].filter((glyph) => glyph > 0 && glyph < source.glyphs);
  while (pending.length > 0) {
    const glyph = pending.pop() as number;
    if (kept.has(glyph)) continue;
    kept.add(glyph);
    const [start, end] = source.outline(glyph);
    if (end <= start) continue;
    const at = source.glyf.offset + start;
    // A negative contour count marks a composite.
    if (source.read.i16(at) < 0) pending.push(...componentsOf(source.read, at));
  }
  return kept;
}

/** A font file with only these glyphs' outlines (plus .notdef and composites' parts), its `loca` long. */
export function subsetFont(source: GlyphSource, used: Iterable<number>): Uint8Array {
  const { read, glyphs } = source;
  const kept = keptGlyphs(source, used);
  const starts = new Uint32Array(glyphs + 1);
  const outlines: Uint8Array[] = [];
  let length = 0;
  for (let glyph = 0; glyph < glyphs; glyph++) {
    starts[glyph] = length;
    if (!kept.has(glyph)) continue;
    const [start, end] = source.outline(glyph);
    if (end <= start) continue;
    const data = read.bytes.subarray(source.glyf.offset + start, source.glyf.offset + end);
    const outline = new Uint8Array(wordAligned(data.length));
    outline.set(data);
    outlines.push(outline);
    length += outline.length;
  }
  starts[glyphs] = length;
  const glyf = new Uint8Array(length);
  outlines.reduce((at, outline) => {
    glyf.set(outline, at);
    return at + outline.length;
  }, 0);
  const loca = new Uint8Array((glyphs + 1) * 4);
  const locaView = new DataView(loca.buffer);
  for (const [glyph, start] of starts.entries()) locaView.setUint32(glyph * 4, start);
  const head = read.bytes.slice(source.head.offset, source.head.offset + source.head.length);
  const headView = new DataView(head.buffer);
  headView.setInt16(50, 1); // long loca
  headView.setUint32(8, 0); // the file's checksum adjustment, which PDF readers don't check
  const rebuilt = new Map([
    ["glyf", glyf],
    ["loca", loca],
    ["head", head],
  ]);
  const tables: [string, Uint8Array][] = [];
  for (const tag of KEPT_TABLES) {
    const spot = source.tables.get(tag);
    const data = rebuilt.get(tag) ?? (spot ? read.bytes.subarray(spot.offset, spot.offset + spot.length) : null);
    if (data) tables.push([tag, data]);
  }
  return assembleFont(tables);
}
