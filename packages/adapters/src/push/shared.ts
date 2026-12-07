/** Helpers the phone push senders share; not part of the package's API. */
import type { PushResult } from "./kinds";

/** Base64url without padding. */
export const base64url = (input: string | Uint8Array) => Buffer.from(input).toString("base64url");

/** Runs `fn` over `items` with at most `limit` at once; results in order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let taken = 0;
  async function lane() {
    while (taken < items.length) {
      const index = taken;
      taken++;
      results[index] = await fn(items[index] as T);
    }
  }
  const lanes = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: lanes }, lane));
  return results;
}

/** The DER bytes of a PEM private key (`-----BEGIN PRIVATE KEY-----`, PKCS #8); escaped newlines read as newlines. */
export function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const base64 = pem
    .replace(/\\n/g, "\n")
    .replace(/-----(BEGIN|END)[^-]*-----/g, "")
    .replace(/\s+/g, "");
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length === 0) throw new Error("not a PEM key");
  const der = new Uint8Array(new ArrayBuffer(bytes.length));
  der.set(bytes);
  return der;
}

/** A message that wasn't taken, and whether trying again may help. */
export function notSent(token: string, retryable: boolean, error: string): PushResult {
  return { token, ok: false, unregistered: false, retryable, error };
}

/** A message that went nowhere because nothing here sends it. */
export function skipped(token: string, error: string): PushResult {
  return { token, ok: false, unregistered: false, skipped: true, error };
}

/** A token that can't be the platform's: it never reaches a phone. */
export function gone(token: string, error: string): PushResult {
  return { token, ok: false, unregistered: true, error };
}
