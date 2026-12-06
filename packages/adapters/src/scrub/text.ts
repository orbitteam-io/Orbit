/** Free text in an error report with personal data and credentials taken out. */

import { redactCommon } from "../masking/text";

/**
 * An email as the first group. Where none starts, the rest of the run of `[\w.+-]` is consumed whole: from anywhere
 * in the run the part before `@` reads to its end, so no later start in it can find one either, and trying each
 * would be quadratic on one long word.
 */
const EMAIL_OR_RUN = /([\w.+-]+@[\w-]+(?:\.[\w-]+)+)|[\w.+-]+/g;
/**
 * A JWT. Its first part spans the whole run of `[\w-]`, so only the first `eyJ` that starts a word in a run can
 * begin one; the lazy lookbehind skips later ones, which would read the run to its end again.
 */
const JWT = /\beyJ(?<!\beyJ[\w-]*?eyJ)[\w-]{6,}\.[\w-]{6,}\.[\w-]*/g;
const IPV4 = /\b\d{1,3}(?:\.\d{1,3}){3}\b/g;
/** A possible IPv6 address, compressed (`2001:db8::1`) or with a zone (`fe80::1%en0`); the URL parser decides. */
const IPV6_LIKE = /(?<![\w:.])((?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4})(%[\w.-]+)?(?![\w:])/gi;
/** 32 or more URL-safe characters: a key, a session or a hash. */
const LONG_TOKEN = /(^|[^\w-])([\w-]{32,})/g;
/** A UUID is one of our own ids and is kept. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The values a failed query was given, at the end of its message (`Failed query: <sql>\nparams: <values>`). */
const QUERY_VALUES = /\nparams: [\s\S]*$/;

/** Checked with the URL parser rather than `node:net`: the web app's reports go through this file too. */
function parsesAsIPv6(address: string): boolean {
  try {
    new URL(`http://[${address}]`);
    return true;
  } catch {
    return false;
  }
}

/** Each mask in order, after `redactCommon`. */
const MASKS: ReadonlyArray<(text: string) => string> = [
  (text) => text.replace(JWT, "[jwt]"),
  (text) => text.replace(EMAIL_OR_RUN, (run, email?: string) => (email ? "[email]" : run)),
  (text) => text.replace(IPV4, "[ip]"),
  (text) => text.replace(IPV6_LIKE, (whole, address: string) => (parsesAsIPv6(address) ? "[ip]" : whole)),
  (text) =>
    text.replace(LONG_TOKEN, (whole, before: string, token: string) => (UUID.test(token) ? whole : `${before}[token]`)),
];

/**
 * An exception's message or a breadcrumb with a failed query's values cut, and emails, IP addresses and anything
 * shaped like a credential masked.
 */
export function scrubText(text: string): string {
  const start = redactCommon(text.replace(QUERY_VALUES, "\nparams: [removed]"));
  return MASKS.reduce((masked, mask) => mask(masked), start);
}
