// Browser-only compatibility for the simulation's in-memory approval and provider proof.
// This bundle has no trusted server, authentication credentials or real signing keys.
import { hmac } from "fast-sha256";

const encoder = new TextEncoder();
export function demoBytes(text: string) {
  return encoder.encode(text);
}
export function createHmac(name: string, key: Uint8Array) {
  if (name !== "sha256") throw new Error("Unexpected digest");
  return {
    update(message: string) {
      const bytes = hmac(key, demoBytes(message));
      return {
        digest(encoding: string) {
          if (encoding !== "hex") throw new Error("Unexpected output encoding");
          return Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
        },
      };
    },
  };
}
export function timingSafeEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return mismatch === 0;
}
