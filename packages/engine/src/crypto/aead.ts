import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";
const CIPHER = "aes-256-gcm";

/**
 * A sealed value this key will never open: sealed with another key (another ORBIT_SECRET), for another owner
 * (`aad`), or damaged. Unlike a key service that doesn't answer, trying again changes nothing.
 */
export class SealedValueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SealedValueError";
  }
}

/**
 * AES-256-GCM as `v1.<iv>.<ciphertext>.<tag>`, each part base64url; the version lets the scheme change later. `aad`
 * is authenticated but not stored, so opening with another one (another workspace's id) fails.
 */
export function aesGcmEncrypt(key: Uint8Array, plaintext: Uint8Array, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(CIPHER, key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, ...[iv, ciphertext, tag].map((part) => part.toString("base64url"))].join(".");
}

export function aesGcmDecrypt(key: Uint8Array, encrypted: string, aad: string): Buffer {
  const [version, iv, ciphertext, tag] = encrypted.split(".");
  if (version !== VERSION || !iv || ciphertext === undefined || !tag) {
    throw new SealedValueError("unsupported encrypted value");
  }
  try {
    const decipher = createDecipheriv(CIPHER, key, Buffer.from(iv, "base64url"));
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]);
  } catch (error) {
    // Nothing here leaves the process: a failure is a wrong key, `aad` or tag, never a passing one.
    throw new SealedValueError(error instanceof Error ? error.message : String(error));
  }
}
