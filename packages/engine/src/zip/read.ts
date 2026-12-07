import { inflateRawSync } from "node:zlib";
import { ValidationError } from "../errors/refusals";
import { CENTRAL, DEFLATED, END, FLAG_ENCRYPTED, isSymlinkMode, LOCAL, STORED, viewOf, ZIP64_LOCATOR } from "./layout";

export interface ZipEntry {
  path: string;
  data: Uint8Array;
}

/** A file as the central directory lists it: where its bytes are and their declared size, nothing inflated. */
export interface ZipListing {
  path: string;
  size: number;
  /** A symbolic link (Unix mode in the external attributes): its bytes are a path, not content. */
  symlink: boolean;
  method: number;
  flags: number;
  compressed: number;
  local: number;
}

const badZip = (message: string) => new ValidationError(message, "skill.bad_zip");

/** Where the end record starts, searched backwards past any comment; -1 when there is none. */
function endRecordAt(bytes: Uint8Array, view: DataView): number {
  const nearest = Math.max(0, bytes.length - END.reach);
  for (let at = bytes.length - END.size; at >= nearest; at--) {
    if (view.getUint32(at, true) === END.signature) return at;
  }
  return -1;
}

/**
 * The central directory's files, folders left out. Without zip64 an archive lists at most 65,535 entries: one with
 * more is refused whole, never read in part.
 */
export function listZip(buffer: Uint8Array): ZipListing[] {
  const view = viewOf(buffer);
  const end = endRecordAt(buffer, view);
  if (end < 0) throw badZip("Not a zip file");
  const count = view.getUint16(end + END.entries, true);
  let at = view.getUint32(end + END.directoryOffset, true);
  // A writer past these fields' range (git archive is one) stores their maximum here and the real numbers in a zip64
  // record, located just before: taken as they are, they'd list only the first 65,535 files.
  const hasZip64 =
    end >= ZIP64_LOCATOR.size && view.getUint32(end - ZIP64_LOCATOR.size, true) === ZIP64_LOCATOR.signature;
  if (hasZip64 && (count === 0xffff || at === 0xffffffff)) {
    throw new ValidationError("Too many files to read (max 65,535)", "skill.too_many_files", {
      files: "65,535+",
      max: 65_535,
    });
  }
  const names = new TextDecoder();
  const listed: ZipListing[] = [];
  for (let index = 0; index < count; index++) {
    if (at + CENTRAL.size > buffer.length || view.getUint32(at, true) !== CENTRAL.signature) {
      throw badZip("Corrupt zip (central directory)");
    }
    const field16 = (offset: number) => view.getUint16(at + offset, true);
    const field32 = (offset: number) => view.getUint32(at + offset, true);
    const nameLength = field16(CENTRAL.nameLength);
    const path = names.decode(buffer.subarray(at + CENTRAL.size, at + CENTRAL.size + nameLength));
    if (!path.endsWith("/")) {
      listed.push({
        path,
        size: field32(CENTRAL.size_),
        symlink: isSymlinkMode(field32(CENTRAL.attributes)),
        method: field16(CENTRAL.method),
        flags: field16(CENTRAL.flags),
        compressed: field32(CENTRAL.compressed),
        local: field32(CENTRAL.localOffset),
      });
    }
    at += CENTRAL.size + nameLength + field16(CENTRAL.extraLength) + field16(CENTRAL.commentLength);
  }
  return listed;
}

/** One file's bytes, inflated to its declared size and no further, so a zip bomb can't outgrow what was checked. */
export function inflateZipEntry(buffer: Uint8Array, entry: ZipListing): Uint8Array {
  if (entry.flags & FLAG_ENCRYPTED) throw badZip("Encrypted zips are not supported");
  const view = viewOf(buffer);
  if (entry.local + LOCAL.size > buffer.length || view.getUint32(entry.local, true) !== LOCAL.signature) {
    throw badZip("Corrupt zip (local header)");
  }
  const skipped =
    view.getUint16(entry.local + LOCAL.nameLength, true) + view.getUint16(entry.local + LOCAL.extraLength, true);
  const start = entry.local + LOCAL.size + skipped;
  const packed = buffer.subarray(start, start + entry.compressed);
  let data: Uint8Array;
  switch (entry.method) {
    case STORED:
      data = packed;
      break;
    case DEFLATED:
      data = new Uint8Array(inflateRawSync(packed, { maxOutputLength: Math.max(1, entry.size) }));
      break;
    default:
      throw badZip(`Unsupported compression in ${entry.path}`);
  }
  if (data.byteLength !== entry.size) throw badZip(`Corrupt zip entry ${entry.path}`);
  return data;
}

/**
 * A zip's files (stored or deflated; no zip64, no encryption), its limits checked before anything is inflated so a
 * zip bomb can't get through. What `skip` names comes back empty: never inflated, and not counted in `maxBytes`.
 */
export function readZip(
  buffer: Uint8Array,
  limits: { maxFiles: number; maxBytes: number },
  skip: (path: string) => boolean = () => false,
): ZipEntry[] {
  const listed = listZip(buffer);
  if (listed.length > limits.maxFiles) throw new ValidationError(`Too many files (max ${limits.maxFiles})`);
  let total = 0;
  for (const file of listed) if (!skip(file.path)) total += file.size;
  if (total > limits.maxBytes) throw new ValidationError(`The skill is too large (max ${limits.maxBytes} bytes)`);
  return listed.map((file) => ({
    path: file.path,
    data: skip(file.path) ? new Uint8Array() : inflateZipEntry(buffer, file),
  }));
}
