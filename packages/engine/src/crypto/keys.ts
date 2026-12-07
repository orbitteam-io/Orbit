import { hkdfSync } from "node:crypto";

/**
 * What a key derived from ORBIT_SECRET is for (docs/adr/0004-configuration.md). Each purpose has a key of its own,
 * so a key leaked for one use opens nothing else. A purpose is never renamed: what it protects would stop opening.
 */
export type KeyPurpose =
  | "sessions"
  | "provider-credentials-kek"
  | "git-proxy"
  | "invite-links"
  | "invitations"
  | "invitation-mail"
  | "routine-hooks"
  | "human-pass"
  | "github-app-manifest"
  | "operator-input-digest"
  | "connector-media";

/** HKDF-SHA256 of the secret, 32 bytes. Salt and info are part of every key ever made: never change them. */
export function deriveKey(masterSecret: string, purpose: KeyPurpose): Buffer {
  return Buffer.from(hkdfSync("sha256", masterSecret, "orbit", `orbit/${purpose}/v1`, 32));
}

/** A purpose's key in hex, for libraries that take a secret as a string (Better Auth). */
export function deriveSecret(masterSecret: string, purpose: KeyPurpose): string {
  return deriveKey(masterSecret, purpose).toString("hex");
}
