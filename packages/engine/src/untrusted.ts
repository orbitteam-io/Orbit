/**
 * Outside text on its way to a model (ADR 0053): neutralised, wrapped in `<external_data>` or quoted on one line. The
 * code is in `untrusted/*`.
 */
export { cleanOutside } from "@cyryx-orbit/adapters";
export { quotedUntrusted, UNTRUSTED_MAX_CHARS, untrustedBlock } from "./untrusted/block";
export { HIDDEN_CHARS_NOTE, neutralizeUntrusted } from "./untrusted/neutralize";
