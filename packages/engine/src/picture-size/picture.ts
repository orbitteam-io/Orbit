import { type ByteReader, believable, byteReader, type Size } from "./reader";

/** PNG: its signature, then the IHDR chunk holds the size. */
function png(read: ByteReader): Size | null | undefined {
  if (read.length < 24 || read.u8(0) !== 0x89 || !read.is(1, "PNG") || !read.is(12, "IHDR")) return undefined;
  return believable(read.be32(16), read.be32(20));
}

/** GIF87a and GIF89a: the logical screen. */
function gif(read: ByteReader): Size | null | undefined {
  if (read.length < 10 || !read.is(0, "GIF8")) return undefined;
  return believable(read.le16(6), read.le16(8));
}

/** WebP, lossy (VP8), lossless (VP8L) or extended (VP8X); another chunk first reads as no size. */
function webp(read: ByteReader): Size | null | undefined {
  if (read.length < 30 || !read.is(0, "RIFF") || !read.is(8, "WEBP")) return undefined;
  const SIDE = 0x3fff;
  if (read.is(12, "VP8 ")) return believable(read.le16(26) & SIDE, read.le16(28) & SIDE);
  if (read.is(12, "VP8L")) {
    const packed = read.le32(21);
    return believable((packed & SIDE) + 1, ((packed >>> 14) & SIDE) + 1);
  }
  if (read.is(12, "VP8X")) return believable(read.le24(24) + 1, read.le24(27) + 1);
  return null;
}

/** JPEG start-of-frame markers: C0 to CF but for C4 (Huffman tables), C8 (reserved) and CC (arithmetic coding). */
const isFrameStart = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/**
 * JPEG: the first start-of-frame, walking the segments by their lengths. A picture its EXIF turns shows the other way
 * round, and its box still holds it (`object-fit: contain`).
 */
function jpeg(read: ByteReader): Size | null | undefined {
  if (read.length < 4 || read.u8(0) !== 0xff || read.u8(1) !== 0xd8) return undefined;
  let at = 2;
  while (at + 9 < read.length) {
    if (read.u8(at) !== 0xff) return null;
    const marker = read.u8(at + 1);
    if (marker === 0xff) {
      // Fill bytes before a marker.
      at += 1;
      continue;
    }
    if (isFrameStart(marker)) return believable(read.be16(at + 7), read.be16(at + 5));
    // The end of the picture, or the start of its data: no frame header came first.
    if (marker === 0xd9 || marker === 0xda) return null;
    at += 2 + read.be16(at + 2);
  }
  return null;
}

const FORMATS = [png, gif, webp, jpeg];

/**
 * A picture's size from its first bytes (PNG, GIF, WebP, JPEG), so a conversation draws it in its proportions
 * before it loads (`FileContent.width`/`height`); null for another kind or a header it can't read.
 */
export function imageSize(bytes: Uint8Array): Size | null {
  const read = byteReader(bytes);
  for (const format of FORMATS) {
    const size = format(read);
    if (size !== undefined) return size;
  }
  return null;
}

/** A file card's picture size in a message (`ArtifactLink`), only when both sides are known. */
export const pictureSize = (v: { width?: number | null; height?: number | null }) =>
  v.width && v.height ? { width: v.width, height: v.height } : {};
