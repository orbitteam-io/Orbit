// Narrow browser replacement for the two Node primitives used by the dining simulator.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
export function createHash(name: string) {
  if (name !== "sha256") throw new Error("Unsupported digest");
  const h = sha256.create();
  return {
    update(value: string) {
      h.update(new TextEncoder().encode(value));
      return this;
    },
    digest(encoding: "hex") {
      if (encoding !== "hex") throw new Error("Unsupported encoding");
      return bytesToHex(h.digest());
    },
  };
}
export function randomUUID() {
  const value = globalThis.crypto.getRandomValues(new Uint8Array(16));
  value[6] = ((value[6] ?? 0) & 15) | 64;
  value[8] = ((value[8] ?? 0) & 63) | 128;
  const hex = bytesToHex(value);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
