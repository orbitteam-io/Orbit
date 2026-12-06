/**
 * Credentials masked before text or records leave their place (ADR 0027), and a tool's output read for
 * the person. The parts live in `masking/`.
 */

export { maskSecretFields, withoutTokens } from "./masking/records";
export { maskValuesAfter, redactCommon } from "./masking/text";
export { cutAtWord, errorLineOf, saysDiskFull } from "./masking/tool-output";
