import { byteReader, realSide, type Size } from "./reader";

/** A box of an ISO media file: where its contents start and end, and its four-letter type. */
type Box = { from: number; to: number; type: string };

/**
 * The boxes from `from` to `to`, walked by their sizes and never read through: 64-bit sizes (a size of 1), a last box
 * to the end (a size of 0); the walk stops at a size that doesn't fit.
 */
function* boxesIn(view: DataView, tag4: (at: number) => string, from: number, to: number): Generator<Box> {
  let at = from;
  while (at + 8 <= to) {
    let size = view.getUint32(at);
    let header = 8;
    if (size === 1) {
      if (at + 16 > to) return;
      size = Number(view.getBigUint64(at + 8));
      header = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < header || at + size > to) return;
    yield { from: at + header, to: at + size, type: tag4(at + 4) };
    at += size;
  }
}

/** 16.16 fixed point, to the nearest whole. */
const fixed = (value: number) => Math.round(value / 65536);

/**
 * A video's size as it plays (MP4 and MOV), from its first picture track's header, swapped when the track turns a
 * quarter, so its tile has its shape before it loads. The header may come after the media (a file not written for
 * streaming), which the walk by sizes reaches without reading the media.
 */
export function videoSize(bytes: Uint8Array): Size | null {
  const read = byteReader(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 16) return null;
  const head = read.tag4(4);
  if (head !== "ftyp" && head !== "moov") return null;
  const boxes = (from: number, to: number) => boxesIn(view, read.tag4, from, to);
  const first = (from: number, to: number, type: string) => {
    for (const box of boxes(from, to)) if (box.type === type) return box;
    return null;
  };
  const movie = first(0, bytes.length, "moov");
  if (!movie) return null;
  for (const track of boxes(movie.from, movie.to)) {
    if (track.type !== "trak") continue;
    const header = first(track.from, track.to, "tkhd");
    if (!header) continue;
    // After the version and flags: times (64-bit in version 1, 12 bytes longer), then 16 bytes to the matrix; the
    // size closes the box, 36 bytes past the matrix's start.
    const matrix = header.from + 4 + (bytes[header.from] === 1 ? 32 : 20) + 16;
    if (matrix + 44 > header.to) continue;
    const width = fixed(view.getUint32(matrix + 36));
    const height = fixed(view.getUint32(matrix + 40));
    // A sound track has no size.
    if (!realSide(width) || !realSide(height)) continue;
    // A phone's upright video is often stored lying down with a quarter turn: the matrix's a and d are zero.
    const quarterTurn = view.getInt32(matrix) === 0 && view.getInt32(matrix + 16) === 0;
    return quarterTurn ? { width: height, height: width } : { width, height };
  }
  return null;
}
