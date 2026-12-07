/** File bytes as text, and sizes in words. */

const KB = 1024;
const MB = KB ** 2;
const GB = KB ** 3;

/** `2.3 MB`, `12 KB`, `512 bytes`, `50.0 GB`: sizes in the English agents read. */
export function formatBytes(n: number): string {
  if (n < KB) return `${n} bytes`;
  if (n < MB) return `${Math.round(n / KB)} KB`;
  if (n < GB) return `${(n / MB).toFixed(1)} MB`;
  return `${(n / GB).toFixed(1)} GB`;
}

/** The UTF-16 encoding a byte order mark at the start names, if any. */
function byteOrderOf(bytes: Uint8Array): "utf-16le" | "utf-16be" | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  return null;
}

/** A control byte that plain text doesn't use (tab, line feed and carriage return are text). */
const isStrayControl = (byte: number) =>
  (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d) || byte === 0x7f;

/**
 * The text of file bytes, or null when they are binary. UTF-8 first; a UTF-16 BOM decodes as UTF-16; otherwise
 * bytes with no NUL and few control characters are Windows-1252 text (an Excel CSV export, a Latin-1 file).
 */
export function textOfBytes(bytes: Uint8Array): string | null {
  const byteOrder = byteOrderOf(bytes);
  if (byteOrder) return new TextDecoder(byteOrder).decode(bytes, { stream: true });
  if (bytes.includes(0)) return null;
  try {
    // `stream`: a character cut at the end (the read stopped mid-file) is no reason to call it binary.
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: true });
  } catch {
    let strays = 0;
    for (const byte of bytes) if (isStrayControl(byte)) strays++;
    // Over one stray control byte in twenty reads as binary. A binary file with no NUL and few of them passes:
    // checking known file signatures would catch it.
    return strays > bytes.length / 20 ? null : new TextDecoder("windows-1252").decode(bytes);
  }
}
