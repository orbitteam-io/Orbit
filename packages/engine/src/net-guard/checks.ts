import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { ValidationError } from "../errors";
import { isBlockedAddress } from "./addresses";
import { internalNameRefused, loopbackName, refusedAddress } from "./allowed";
import { HOST_NAME } from "./names";

/** Resolves a host name to its addresses (injected in tests). */
export type ResolveHost = (host: string) => Promise<string[]>;

export const resolveHostDns: ResolveHost = async (host) =>
  (await lookup(host, { all: true })).map((found) => found.address);

/** A URL's host, lowercase and without brackets. */
export const hostOf = (url: URL) => url.hostname.toLowerCase().replace(/^\[|\]$/g, "");

/**
 * The refusal of an address on a private network, with its host (logged by the server, named by the apps along with
 * the settings that would allow it).
 */
export const internalAddress = (host: string) =>
  new ValidationError("This address points to an internal network", "url.internal", { host });

function parsedUrl(raw: string): URL {
  try {
    return new URL(raw);
  } catch {
    throw new ValidationError("Invalid address", "url.invalid");
  }
}

/**
 * Checks a URL a person typed for an outbound connection (custom MCP servers, an org's own storage endpoint): https
 * only, no credentials in it, and neither the host nor any address it resolves to may be private, loopback,
 * link-local or a cloud metadata address (SSRF). DNS can change between this check and the request; the check still
 * stops the obvious cases and every typed-in internal name. Private addresses pass only where the operator allowed
 * them (`allowOutbound`'s hosts and ranges), and then `outboundFetch` checks them again at connect time; loopback and
 * metadata never pass.
 */
export async function assertPublicHttpsUrl(raw: string, resolve: ResolveHost = resolveHostDns): Promise<URL> {
  const url = parsedUrl(raw);
  if (url.protocol !== "https:") throw new ValidationError("Use an https:// address", "url.https_required");
  if (url.username || url.password) {
    throw new ValidationError("The address can't have a user or password", "url.credentials");
  }
  const host = hostOf(url);
  if (internalNameRefused(host)) throw internalAddress(host);
  if (isIP(host)) {
    if (refusedAddress(host, host)) throw internalAddress(host);
    return url;
  }
  let addresses: string[];
  try {
    addresses = await resolve(host);
  } catch {
    throw new ValidationError(`Couldn't find ${host}`, "url.not_found", { host });
  }
  if (addresses.length === 0 || addresses.some((address) => refusedAddress(address, host))) {
    throw internalAddress(host);
  }
  return url;
}

type HostAddress = { ok: true; address: string } | { ok: false; reason: "blocked" | "unreachable" };
const BLOCKED: HostAddress = { ok: false, reason: "blocked" };
const UNREACHABLE: HostAddress = { ok: false, reason: "unreachable" };

/**
 * A host a person typed for a direct connection (a database): an address to connect to that is not private,
 * loopback, link-local or metadata. Resolved on every new connection (DNS rebinding); the caller connects to the
 * returned address, never to the name again. `internet`: whether people and services on the internet reach it (this
 * server's own address), so the operator's allow-lists (`allowOutbound`) don't make a private one count.
 */
export async function publicHostAddress(
  host: string,
  resolve: ResolveHost = resolveHostDns,
  options: { internet?: boolean } = {},
): Promise<HostAddress> {
  const name = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  const internet = options.internet;
  const refused = (address: string) => (internet ? isBlockedAddress(address) : refusedAddress(address, name));
  const nameRefused = internet
    ? loopbackName(name) || name.endsWith(".local") || name.endsWith(".internal")
    : internalNameRefused(name);
  if (nameRefused) return { ...BLOCKED };
  if (isIP(name)) return refused(name) ? { ...BLOCKED } : { ok: true, address: name };
  if (!HOST_NAME.test(name)) return { ...BLOCKED };
  let addresses: string[];
  try {
    addresses = await resolve(name);
  } catch {
    return { ...UNREACHABLE };
  }
  const first = addresses[0];
  if (!first) return { ...UNREACHABLE };
  if (addresses.some(refused)) return { ...BLOCKED };
  return { ok: true, address: first };
}
