import type { FontReader, TableSpot } from "./sfnt";

/**
 * Where the subtables used live: format 12 (all of Unicode; Windows' full repertoire first, else the first Unicode
 * one) and format 4 (the Basic Multilingual Plane, Windows' or Unicode's). -1 for none.
 */
function subtables(read: FontReader, cmap: TableSpot) {
  let bmp = -1;
  let full = -1;
  for (let index = 0; cmap.length > 0 && index < read.u16(cmap.offset + 2); index++) {
    const record = cmap.offset + 4 + index * 8;
    const platform = read.u16(record);
    const encoding = read.u16(record + 2);
    const at = cmap.offset + read.u32(record + 4);
    const format = read.u16(at);
    if (format === 12 && platform === 3 && encoding === 10) full = at;
    if (format === 12 && platform === 0 && full < 0) full = at;
    if (format === 4 && bmp < 0 && (platform === 0 || (platform === 3 && encoding === 1))) bmp = at;
  }
  return { bmp, full };
}

/** Format 12: groups of consecutive characters on consecutive glyphs. */
function fromGroups(read: FontReader, at: number, codePoint: number) {
  const groups = read.u32(at + 12);
  for (let group = 0; group < groups; group++) {
    const record = at + 16 + group * 12;
    const first = read.u32(record);
    const last = read.u32(record + 4);
    if (codePoint >= first && codePoint <= last) return read.u32(record + 8) + (codePoint - first);
  }
  return 0;
}

/** Format 4: segments by their last character, each with a delta and maybe an offset into the glyph list. */
function fromSegments(read: FontReader, at: number, codePoint: number) {
  const width = read.u16(at + 6); // two bytes per segment
  const lasts = at + 14;
  const firsts = lasts + width + 2;
  const deltas = firsts + width;
  const rangeOffsets = deltas + width;
  for (let segment = 0; segment < width; segment += 2) {
    if (codePoint > read.u16(lasts + segment)) continue;
    const first = read.u16(firsts + segment);
    if (codePoint < first) return 0;
    const rangeOffset = read.u16(rangeOffsets + segment);
    const delta = read.u16(deltas + segment);
    if (rangeOffset === 0) return (codePoint + delta) & 0xffff;
    const glyph = read.u16(rangeOffsets + segment + rangeOffset + (codePoint - first) * 2);
    return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
  }
  return 0;
}

/**
 * A character's glyph (0 when missing), each answer kept. A subset written here has no cmap (a PDF names glyphs by
 * id), so every character is glyph 0 there.
 */
export function characterMap(read: FontReader, cmap: TableSpot | undefined) {
  const { bmp, full } = subtables(read, cmap ?? { offset: 0, length: 0 });
  const known = new Map<number, number>();
  return (codePoint: number): number => {
    const hit = known.get(codePoint);
    if (hit !== undefined) return hit;
    let glyph = 0;
    if (full >= 0) glyph = fromGroups(read, full, codePoint);
    else if (bmp >= 0 && codePoint <= 0xffff) glyph = fromSegments(read, bmp, codePoint);
    known.set(codePoint, glyph);
    return glyph;
  };
}
