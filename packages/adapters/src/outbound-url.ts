/**
 * What may leave in an address an agent opens (ADR 0117). The parts live in `outbound/`: credential shapes,
 * address forms, fingerprints of private text, and the check itself.
 */

export { foldText, normalizeUrl, urlsIn } from "./outbound/addresses";
export {
  OUTBOUND_MESSAGES,
  OutboundAddressError,
  type OutboundCode,
  outboundUrlProblem,
  urlCopiesPrivateText,
} from "./outbound/check";
export { KEY_SHAPES, maskKeyShapes, PRIVATE_KEY, replaceShapes, SIGNED_SHAPES } from "./outbound/key-shapes";
export { TextPrints } from "./outbound/text-prints";
