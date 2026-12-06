import { sniffImage } from "./avatars";

/**
 * What a model may be shown as a picture, for every tool that hands it one: a screenshot, a page, a file a person
 * pasted in the chat, an MCP result.
 *
 * The size: the providers cap one picture at 5 MB once it is base64, about 3.75 MB of bytes, so 3.5 MB leaves room
 * for the encoding's padding. A bigger one is described in words instead (`file-reader.ts`).
 */
export const MODEL_IMAGE_BYTES = 3_500_000;

/** "GIF8": the first bytes of every GIF. */
const isGif = (bytes: Uint8Array) => bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38;

/**
 * The picture's type read from its bytes, among those the models take (PNG, JPEG, WebP, GIF), else null. The type a
 * file claims is never trusted: the APIs refuse a picture sent under another type than its own.
 */
export const sniffModelImage = (bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | "image/gif" | null =>
  sniffImage(bytes) ?? (isGif(bytes) ? "image/gif" : null);
