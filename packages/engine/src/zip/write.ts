import { deflateRawSync } from "node:zlib";
import { crc32 } from "./crc";
import { CENTRAL, DEFLATED, END, FLAG_UTF8_NAMES, LOCAL, STORED, VERSION } from "./layout";

/** A record: its fixed part filled by `fill` (little-endian), then `tail` bytes after it. */
function record(
  size: number,
  tail: Uint8Array[],
  fill: (put16: (at: number, value: number) => void, put32: (at: number, value: number) => void) => void,
) {
  const bytes = new Uint8Array(size + tail.reduce((sum, part) => sum + part.length, 0));
  const view = new DataView(bytes.buffer);
  fill(
    (at, value) => view.setUint16(at, value, true),
    (at, value) => view.setUint32(at, value, true),
  );
  let at = size;
  for (const part of tail) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

/**
 * A zip of these files (names in UTF-8; text written as UTF-8, bytes as they are): what Word, Excel and PowerPoint
 * files are written with here. Entries are deflated unless `store` keeps one as it is (a picture is compressed
 * already). No zip64, so at most 65,535 files and 4 GiB.
 */
export function zip(files: [string, string | Uint8Array][], options: { store?: (path: string) => boolean } = {}) {
  const utf8 = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let written = 0;
  for (const [path, content] of files) {
    const name = utf8.encode(path);
    const plain = typeof content === "string" ? utf8.encode(content) : content;
    const method = options.store?.(path) === true ? STORED : DEFLATED;
    const packed = method === STORED ? plain : new Uint8Array(deflateRawSync(plain));
    const crc = crc32(plain);
    const local = record(LOCAL.size, [name, packed], (put16, put32) => {
      put32(0, LOCAL.signature);
      put16(4, VERSION);
      put16(6, FLAG_UTF8_NAMES);
      put16(8, method);
      put32(14, crc);
      put32(18, packed.length);
      put32(22, plain.length);
      put16(LOCAL.nameLength, name.length);
    });
    const offset = written;
    directory.push(
      record(CENTRAL.size, [name], (put16, put32) => {
        put32(0, CENTRAL.signature);
        put16(4, VERSION);
        put16(6, VERSION);
        put16(CENTRAL.flags, FLAG_UTF8_NAMES);
        put16(CENTRAL.method, method);
        put32(16, crc);
        put32(CENTRAL.compressed, packed.length);
        put32(CENTRAL.size_, plain.length);
        put16(CENTRAL.nameLength, name.length);
        put32(CENTRAL.localOffset, offset);
      }),
    );
    parts.push(local);
    written += local.length;
  }
  const directorySize = directory.reduce((sum, entry) => sum + entry.length, 0);
  const end = record(END.size, [], (put16, put32) => {
    put32(0, END.signature);
    put16(8, directory.length);
    put16(END.entries, directory.length);
    put32(12, directorySize);
    put32(END.directoryOffset, written);
  });
  return record(0, [...parts, ...directory, end], () => {});
}
