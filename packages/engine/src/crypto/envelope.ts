import { randomBytes } from "node:crypto";
import type { KeyWrapper } from "@cyryx-orbit/adapters";
import { aesGcmDecrypt, aesGcmEncrypt } from "./aead";
import { deriveKey } from "./keys";

/**
 * The key-encryption key of a server of one's own, derived from ORBIT_SECRET. Orbit Cloud puts a KMS-backed
 * `KeyWrapper` in its place through a module.
 */
export function createLocalKeyWrapper(masterSecret: string): KeyWrapper {
  const kek = deriveKey(masterSecret, "provider-credentials-kek");
  const bound = (aad: string) => `kek|${aad}`;
  return {
    id: "local:v1",
    wrap: async (dataKey, aad) => aesGcmEncrypt(kek, dataKey, bound(aad)),
    unwrap: async (wrapped, aad) => aesGcmDecrypt(kek, wrapped, bound(aad)),
  };
}

export interface SealedSecret {
  ciphertext: string;
  wrappedDataKey: string;
  kekId: string;
}

/** Envelope encryption: a new random data key seals the secret and the wrapper seals that key, both bound to `aad`. */
export async function sealSecret(wrapper: KeyWrapper, plaintext: string, aad: string): Promise<SealedSecret> {
  const dataKey = randomBytes(32);
  try {
    const ciphertext = aesGcmEncrypt(dataKey, Buffer.from(plaintext, "utf8"), aad);
    return { ciphertext, wrappedDataKey: await wrapper.wrap(dataKey, aad), kekId: wrapper.id };
  } finally {
    dataKey.fill(0);
  }
}

/** A sealed secret opened with the wrapper its `kekId` names. */
export async function openSecret(wrappers: KeyWrapper[], sealed: SealedSecret, aad: string): Promise<string> {
  const wrapper = wrappers.find((w) => w.id === sealed.kekId);
  if (!wrapper) throw new Error(`no key wrapper for ${sealed.kekId}`);
  const dataKey = Buffer.from(await wrapper.unwrap(sealed.wrappedDataKey, aad));
  try {
    return aesGcmDecrypt(dataKey, sealed.ciphertext, aad).toString("utf8");
  } finally {
    dataKey.fill(0);
  }
}
