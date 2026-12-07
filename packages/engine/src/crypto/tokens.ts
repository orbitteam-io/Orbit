import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { deriveKey, type KeyPurpose } from "./keys";

/** An HMAC-SHA256 of `value` under a purpose's key. */
const keyed = (masterSecret: string, purpose: KeyPurpose, value: string) =>
  createHmac("sha256", deriveKey(masterSecret, purpose)).update(value);

/**
 * A workspace invitation link's token (ADR 0068): an HMAC of the link's id, so the link can be shown again while only
 * its hash is stored. A new ORBIT_SECRET makes every link's token stop matching.
 */
export const inviteLinkToken = (masterSecret: string, linkId: string) =>
  keyed(masterSecret, "invite-links", linkId).digest("base64url");

/** The signature on a link a vendor fetches a Drive file from for an hour (ADR 0170: Threads' and TikTok's media). */
export const connectorMediaSignature = (masterSecret: string, payload: string) =>
  keyed(masterSecret, "connector-media", payload).digest("base64url");

/**
 * An email invitation's token (ADR 0090), made like a link's from its id: its link can be copied again, and sending
 * it again keeps it, while only its hash is stored.
 */
export const invitationToken = (masterSecret: string, invitationId: string) =>
  keyed(masterSecret, "invitations", invitationId).digest("base64url");

/**
 * The `?mail=` proof only the invitation's own email carries (ADR 0090). An admin's copied link has none, so accepting
 * with it is what shows the mailbox got the message, and only then is the address confirmed.
 */
export const invitationMailProof = (masterSecret: string, invitationId: string) =>
  keyed(masterSecret, "invitation-mail", invitationId).digest("base64url");

/** The token in a routine's webhook address (ADR 0106), from its hook's key id. */
export const routineHookToken = (masterSecret: string, keyId: string) =>
  keyed(masterSecret, "routine-hooks", keyId).digest("base64url");

/**
 * What stands for a tool call's input in the operator API (ADR 0056): an HMAC of the input's hash under this server's
 * secret, tied to the call's workspace and cut to 16 hex characters. Equal inputs in one workspace share it; it
 * compares with nothing of another workspace or server, and leads back to nothing.
 */
export const operatorInputDigest = (masterSecret: string, orgId: string, inputHash: string) =>
  keyed(masterSecret, "operator-input-digest", `${orgId}:${inputHash}`).digest("hex").slice(0, 16);

/** `claims` as a compact JWS (RFC 7515) JWT, signed HS256 with the secret's UTF-8 bytes. */
export function signJwtHs256(claims: Record<string, unknown>, secret: string): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const signed = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}`;
  return `${signed}.${createHmac("sha256", secret).update(signed).digest("base64url")}`;
}

/** A random URL-safe token (an invitation link's, say). */
export const randomToken = (bytes = 24) => randomBytes(bytes).toString("base64url");

export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** Equal strings, compared in constant time once their lengths match. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
