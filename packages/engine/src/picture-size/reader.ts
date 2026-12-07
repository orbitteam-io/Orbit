/** Reads numbers and tags out of a file's first bytes; past the end every byte reads as 0. */
export function byteReader(bytes: Uint8Array) {
  const u8 = (at: number) => bytes[at] ?? 0;
  return {
    length: bytes.length,
    u8,
    be16: (at: number) => (u8(at) << 8) | u8(at + 1),
    le16: (at: number) => u8(at) | (u8(at + 1) << 8),
    le24: (at: number) => u8(at) | (u8(at + 1) << 8) | (u8(at + 2) << 16),
    le32: (at: number) => u8(at) | (u8(at + 1) << 8) | (u8(at + 2) << 16) | (u8(at + 3) << 24),
    be32: (at: number) => ((u8(at) << 24) | (u8(at + 1) << 16) | (u8(at + 2) << 8) | u8(at + 3)) >>> 0,
    /** Whether the bytes at `at` spell `tag` (one byte per character). */
    is: (at: number, tag: string) => {
      for (let k = 0; k < tag.length; k++) if (u8(at + k) !== tag.charCodeAt(k)) return false;
      return true;
    },
    /** Four bytes as characters, a box's type. */
    tag4: (at: number) => String.fromCharCode(u8(at), u8(at + 1), u8(at + 2), u8(at + 3)),
  };
}

export type ByteReader = ReturnType<typeof byteReader>;

/** The largest side believed: anything past it is a header read wrong. */
const MAX_SIDE = 100_000;

export type Size = { width: number; height: number };

/** A size, when both sides are positive and believable. */
export const believable = (width: number, height: number): Size | null =>
  width > 0 && height > 0 && width <= MAX_SIDE && height <= MAX_SIDE ? { width, height } : null;

/** Whether a side read from a header is a real one (a sound track's is 0). */
export const realSide = (side: number) => side !== 0 && !Number.isNaN(side) && side <= MAX_SIDE;
