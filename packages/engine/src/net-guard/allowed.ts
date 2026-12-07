import { BlockList, isIP } from "node:net";
import { alwaysBlocked, isBlockedAddress, plainAddress } from "./addresses";

/**
 * What the operator of a self-hosted server lets typed-in addresses reach, set once at boot (ADR 0210): host names
 * and `*.suffix`es, and address ranges.
 */
let hosts: readonly string[] = [];
let ranges: BlockList | null = null;
/** Plain `fetch` for addresses a workspace names (`allowPrivateOutbound`). */
let privateFetch = false;

/** A host as compared: lowercase, one trailing dot dropped. */
const comparable = (host: string) => host.toLowerCase().replace(/\.$/, "");

/**
 * The networks a self-hosted server's operator lets typed-in addresses reach (`OUTBOUND_ALLOW_HOSTS`,
 * `OUTBOUND_ALLOW_CIDRS`, ADR 0210): a Tailscale tailnet, a LAN. Set once at boot; called with nothing, it clears
 * both. Hosts are names (`nas.example.com`) or suffixes (`*.tail1234.ts.net`); ranges are CIDRs or single addresses.
 * Throws on an entry that isn't one (the config refuses those first).
 */
export function allowOutbound(list: { hosts?: readonly string[]; cidrs?: readonly string[] } = {}) {
  hosts = (list.hosts ?? []).map((host) => comparable(host.trim())).filter(Boolean);
  const cidrs = (list.cidrs ?? []).map((cidr) => cidr.trim()).filter(Boolean);
  if (cidrs.length === 0) {
    ranges = null;
    return;
  }
  const next = new BlockList();
  for (const entry of cidrs) {
    const [address = "", bits] = entry.split("/");
    const family = isIP(address);
    if (!family) throw new Error(`Not an address or a CIDR range: ${entry}`);
    const type = family === 6 ? "ipv6" : "ipv4";
    if (bits === undefined) next.addAddress(address, type);
    else next.addSubnet(address, Number(bits), type);
  }
  ranges = next;
}

/** Whether the operator named anything to let through. */
export const allowListSet = () => hosts.length > 0 || ranges !== null;

/** The name itself, or a name under a `*.suffix` (never the suffix alone). */
export function hostAllowed(host: string): boolean {
  const name = comparable(host);
  return hosts.some((entry) => (entry.startsWith("*.") ? name.endsWith(entry.slice(1)) : name === entry));
}

function rangeAllowed(address: string): boolean {
  if (!ranges) return false;
  const ip = plainAddress(address);
  const family = isIP(ip);
  return family !== 0 && ranges.check(ip, family === 6 ? "ipv6" : "ipv4");
}

/**
 * Whether the guard refuses to connect to `address` for `host`: a blocked address unless the operator let its host or
 * its range through, and never one that is always blocked.
 */
export function refusedAddress(address: string, host: string): boolean {
  if (!isBlockedAddress(address)) return false;
  if (alwaysBlocked(address)) return true;
  return !(hostAllowed(host) || rangeAllowed(address));
}

/** Names that only mean this machine: refused whatever is allowed. */
export const loopbackName = (host: string) => host === "localhost" || host.endsWith(".localhost");

/** Names that never leave the local network, refused without being resolved unless the operator allowed the host. */
export function internalNameRefused(host: string): boolean {
  if (loopbackName(host)) return true;
  const localOnly = host.endsWith(".local") || host.endsWith(".internal");
  return localOnly && !hostAllowed(host);
}

/**
 * Lets addresses a workspace names be fetched with plain `fetch`. Off unless the server turns it on at boot, where
 * its operator lets workspaces reach its own network (`allowsPrivateEndpoints`: self-hosted and closed to sign-up, or
 * `MODEL_ENDPOINTS_PRIVATE=true`).
 */
export function allowPrivateOutbound(on = true) {
  privateFetch = on;
}

export const privateOutboundOn = () => privateFetch;
