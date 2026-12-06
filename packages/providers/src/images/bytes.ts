import { ProviderError } from "../types";
import type { MadeImage } from "./models";

/** The largest picture a provider's answer may carry, decoded. */
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

/** The magic bytes each picture type starts with, at their offsets, and the least length to check them. */
const SIGNATURES: { type: string; least: number; marks: [offset: number, bytes: number[]][] }[] = [
  { type: "image/png", least: 8, marks: [[0, [0x89, 0x50, 0x4e, 0x47]]] },
  { type: "image/jpeg", least: 3, marks: [[0, [0xff, 0xd8, 0xff]]] },
  {
    type: "image/webp",
    least: 12,
    marks: [
      [0, [0x52, 0x49, 0x46, 0x46]],
      [8, [0x57, 0x45, 0x42, 0x50]],
    ],
  },
  { type: "image/gif", least: 6, marks: [[0, [0x47, 0x49, 0x46]]] },
];

/** A picture's type from its first bytes (PNG, JPEG, WebP or GIF), or null. */
export function imageTypeOf(bytes: Uint8Array): string | null {
  for (const signature of SIGNATURES) {
    if (bytes.length < signature.least) continue;
    const matches = signature.marks.every(([offset, mark]) => mark.every((value, i) => bytes[offset + i] === value));
    if (matches) return signature.type;
  }
  return null;
}

/** The longest base64 text that can still decode within `MAX_IMAGE_BYTES`. */
const MAX_BASE64_CHARS = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 4;

/**
 * A base64 picture from a provider's answer as bytes, with its type read from the bytes (never taken from the
 * answer). A `ProviderError` for anything that isn't a picture or is too large.
 */
export function decodeImage(data: string): MadeImage {
  const base64 = data.replace(/^data:[^;,]+;base64,/, "").replace(/\s+/g, "");
  if (base64.length > MAX_BASE64_CHARS) throw new ProviderError("the provider's picture is too large", false);
  const bytes = new Uint8Array(Buffer.from(base64, "base64"));
  const mediaType = imageTypeOf(bytes);
  if (!mediaType) throw new ProviderError("could not read the provider's picture", true);
  return { mediaType, bytes };
}

/** Bytes as base64, for a reference picture sent to a provider. */
export const bytesToBase64 = (bytes: Uint8Array) =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
