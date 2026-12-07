/**
 * The server's own cryptography: keys derived per purpose from ORBIT_SECRET, AES-256-GCM sealing, envelope
 * encryption of provider keys (ADR 0007) and the HMAC tokens of links and hooks. The code is in `crypto/*`.
 */
export { aesGcmDecrypt, aesGcmEncrypt, SealedValueError } from "./crypto/aead";
export { createLocalKeyWrapper, openSecret, type SealedSecret, sealSecret } from "./crypto/envelope";
export { deriveSecret, type KeyPurpose } from "./crypto/keys";
export {
  connectorMediaSignature,
  invitationMailProof,
  invitationToken,
  inviteLinkToken,
  operatorInputDigest,
  randomToken,
  routineHookToken,
  safeEqual,
  sha256,
  signJwtHs256,
} from "./crypto/tokens";
