import { isIP } from "node:net";

/** Two or more dotted labels of letters, digits and inner hyphens. */
export const HOST_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** Name suffixes that never leave a local network: loopback, mDNS, private use and the special-use ones. */
const LOCAL_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".test", ".example", ".invalid"];
const LONGEST_NAME = 253;
const LONGEST_LABEL = 63;

/**
 * A `Host` header, or a host an operator typed, as one comparable hostname: lower case, one trailing dot dropped.
 * Null for anything else: a port, an IP address (bracketed or not), a single label, a scheme, path or user, a label
 * past 63 characters or a name past 253. The one place every check of a registered host (ADR 0194) reads it.
 */
export function normalizeHost(value: string | null | undefined): string | null {
  if (!value) return null;
  const name = value.toLowerCase().replace(/\.$/, "");
  if (name.length > LONGEST_NAME || isIP(name) || !HOST_NAME.test(name)) return null;
  return name.split(".").some((label) => label.length > LONGEST_LABEL) ? null : name;
}

/**
 * Whether a host is a public DNS name, from the name alone (nothing is resolved): dotted, not an IP address, not
 * `localhost` and under no local-only suffix. For a name others read as this server's own (a Web Push contact), never
 * as a check before connecting (`publicHostAddress` resolves).
 */
export function isPublicHostName(host: string): boolean {
  const name = host.trim().toLowerCase().replace(/\.$/, "");
  if (isIP(name) || !HOST_NAME.test(name)) return false;
  return LOCAL_SUFFIXES.every((suffix) => !name.endsWith(suffix));
}
