/** A table's place in the font file. */
export interface TableSpot {
  offset: number;
  length: number;
}

/** Big-endian reads over the file; past its end they throw (a font that lies about its tables isn't drawn). */
export function fontReader(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    bytes,
    u16: (at: number) => view.getUint16(at),
    i16: (at: number) => view.getInt16(at),
    u32: (at: number) => view.getUint32(at),
  };
}

export type FontReader = ReturnType<typeof fontReader>;

/** The table directory: each table's tag (four characters) and where it is. A tag listed twice keeps its last. */
export function tableDirectory(read: FontReader): Map<string, TableSpot> {
  const spots = new Map<string, TableSpot>();
  const tables = read.u16(4);
  for (let index = 0; index < tables; index++) {
    const record = 12 + index * 16;
    const tag = String.fromCharCode(...[0, 1, 2, 3].map((k) => read.bytes[record + k] ?? 0));
    spots.set(tag, { offset: read.u32(record + 8), length: read.u32(record + 12) });
  }
  return spots;
}

/** Rounded up to a whole number of 4-byte words, as tables are laid out. */
export const wordAligned = (length: number) => (length + 3) & ~3;

/** A table's checksum: its 4-byte words summed, the last one padded with zeros. */
function tableChecksum(data: Uint8Array) {
  const words = new Uint8Array(wordAligned(data.length));
  words.set(data);
  const view = new DataView(words.buffer);
  let sum = 0;
  for (let at = 0; at < words.length; at += 4) sum = (sum + view.getUint32(at)) >>> 0;
  return sum;
}

/** The largest power of two not above `n`, and its log. */
function powerBelow(n: number) {
  let power = 1;
  let log = 0;
  while (power * 2 <= n) {
    power *= 2;
    log += 1;
  }
  return { power, log };
}

/** A TrueType file of these tables, listed by tag and each starting on a 4-byte boundary. */
export function assembleFont(tables: [string, Uint8Array][]): Uint8Array {
  tables.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const count = tables.length;
  const directoryEnd = 12 + count * 16;
  const total = tables.reduce((sum, [, data]) => sum + wordAligned(data.length), directoryEnd);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  const { power, log } = powerBelow(count);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, count);
  view.setUint16(6, power * 16);
  view.setUint16(8, log);
  view.setUint16(10, count * 16 - power * 16);
  let offset = directoryEnd;
  for (const [index, [tag, data]] of tables.entries()) {
    const record = 12 + index * 16;
    for (let k = 0; k < 4; k++) out[record + k] = tag.charCodeAt(k);
    view.setUint32(record + 4, tableChecksum(data));
    view.setUint32(record + 8, offset);
    view.setUint32(record + 12, data.length);
    out.set(data, offset);
    offset += wordAligned(data.length);
  }
  return out;
}
