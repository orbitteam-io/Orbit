/** Where things are in a zip (PKWARE's APPNOTE): each record's signature, fixed size, and the fields read here. */
export const LOCAL = {
  signature: 0x04034b50,
  size: 30,
  /** Lengths of the name and the extra field that follow the fixed part. */
  nameLength: 26,
  extraLength: 28,
} as const;

export const CENTRAL = {
  signature: 0x02014b50,
  size: 46,
  flags: 8,
  method: 10,
  compressed: 20,
  size_: 24,
  nameLength: 28,
  extraLength: 30,
  commentLength: 32,
  /** External attributes: a Unix mode in the high half. */
  attributes: 38,
  localOffset: 42,
} as const;

export const END = {
  signature: 0x06054b50,
  size: 22,
  /** The farthest the record can sit from the end: its size plus the longest comment. */
  reach: 22 + 0xffff,
  entries: 10,
  directoryOffset: 16,
} as const;

/** The zip64 end locator, 20 bytes right before the end record when there is one. */
export const ZIP64_LOCATOR = { signature: 0x07064b50, size: 20 } as const;

/** General-purpose flag bits. */
export const FLAG_ENCRYPTED = 0x1;
export const FLAG_UTF8_NAMES = 0x0800;

export const STORED = 0;
export const DEFLATED = 8;

/** The version both "made by" and "needed" say: 2.0, deflate. */
export const VERSION = 20;

const MODE_TYPE = 0o170000;
const MODE_SYMLINK = 0o120000;

/** Whether external attributes hold a Unix symbolic link's mode. */
export const isSymlinkMode = (attributes: number) => ((attributes >>> 16) & MODE_TYPE) === MODE_SYMLINK;

/** A little-endian view over exactly these bytes. */
export const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
