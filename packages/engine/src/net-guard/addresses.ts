import { isIP } from "node:net";

/** The eight 16-bit groups of an IPv6 address. */
type Groups = [number, number, number, number, number, number, number, number];

const DOTTED_TAIL = /:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/**
 * The groups of an IPv6 literal in any spelling: compressed (`::`), full, or ending in a dotted IPv4 address. The
 * range checks read these numbers, never a prefix of the text, so another spelling of the same address (a hex
 * IPv4-mapped form) can't slip past them. Null when it can't be read.
 */
function groupsOf(ip: string): Groups | null {
  let text = ip;
  const dotted = DOTTED_TAIL.exec(text);
  if (dotted) {
    const bytes = dotted.slice(1, 5).map(Number);
    if (bytes.some((byte) => byte > 255)) return null;
    const [b0 = 0, b1 = 0, b2 = 0, b3 = 0] = bytes;
    const pair = (high: number, low: number) => ((high << 8) | low).toString(16);
    text = `${text.slice(0, dotted.index + 1)}${pair(b0, b1)}:${pair(b2, b3)}`;
  }
  const sides = text.split("::");
  if (sides.length > 2) return null;
  const read = (side: string) => (side === "" ? [] : side.split(":").map((group) => Number.parseInt(group, 16)));
  const before = read(sides[0] ?? "");
  let groups = before;
  if (sides.length === 2) {
    const after = read(sides[1] ?? "");
    groups = [...before, ...new Array(8 - before.length - after.length).fill(0), ...after];
  }
  const readable =
    groups.length === 8 && groups.every((group) => !Number.isNaN(group) && group >= 0 && group <= 0xffff);
  return readable ? (groups as Groups) : null;
}

/** IPv4-mapped (::ffff:a.b.c.d) or IPv4-compatible (::a.b.c.d), in any spelling: the IPv4 address the socket reaches. */
function carriedIpv4(groups: Groups): string | null {
  const zeros = groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0;
  if (!zeros || (groups[5] !== 0 && groups[5] !== 0xffff)) return null;
  return `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
}

/** Lowercase, without brackets. */
const unbracketed = (address: string) => {
  const ip = address.toLowerCase();
  return ip.startsWith("[") && ip.endsWith("]") ? ip.slice(1, -1) : ip;
};

/** The first two numbers of a dotted IPv4 address. */
const ipv4Head = (ip: string): [number, number] => {
  const [a = 0, b = 0] = ip.split(".").map(Number);
  return [a, b];
};

const uniqueLocal = (first: number) => (first & 0xfe00) === 0xfc00;
const linkLocal = (first: number) => (first & 0xffc0) === 0xfe80;
const multicast = (first: number) => (first & 0xff00) === 0xff00;

function blockedIpv4(ip: string): boolean {
  const [a, b] = ipv4Head(ip);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    // Link-local, the cloud metadata address 169.254.169.254 among them.
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    // Carrier-grade NAT.
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    // Multicast and reserved.
    a >= 224
  );
}

/**
 * Whether an address is one no outbound request should reach by default: private, loopback, link-local (cloud
 * metadata), carrier-grade NAT, multicast, reserved, or not an address at all. An IPv6 address that can't be read
 * counts as internal.
 */
export function isBlockedAddress(address: string): boolean {
  const ip = unbracketed(address);
  const family = isIP(ip);
  if (family === 4) return blockedIpv4(ip);
  if (family !== 6) return true;
  const groups = groupsOf(ip);
  if (!groups) return true;
  // Also ::1 and ::, read as 0.0.0.1 and 0.0.0.0.
  const ipv4 = carriedIpv4(groups);
  if (ipv4 !== null) return isBlockedAddress(ipv4);
  // Unique local fc00::/7 holds AWS's metadata address fd00:ec2::254.
  return uniqueLocal(groups[0]) || linkLocal(groups[0]) || multicast(groups[0]);
}

/** An address as the socket sees it: no brackets, lowercase, an IPv4 address carried in IPv6 as IPv4. */
export function plainAddress(address: string): string {
  const ip = unbracketed(address);
  if (isIP(ip) !== 6) return ip;
  const groups = groupsOf(ip);
  return (groups && carriedIpv4(groups)) ?? ip;
}

/** Alibaba Cloud's metadata address, inside the carrier-grade NAT range a tailnet uses. */
const ALIBABA_METADATA = "100.100.100.200";
/** AWS's IPv6 metadata address, fd00:ec2::254. */
const isAwsMetadata = (groups: Groups) =>
  groups[0] === 0xfd00 &&
  groups[1] === 0xec2 &&
  groups.slice(2, 7).every((group) => group === 0) &&
  groups[7] === 0x254;

/**
 * The addresses no setting lets through: loopback and unspecified, link-local (169.254.169.254 among them), the other
 * clouds' metadata addresses, multicast and reserved, and anything that isn't an address.
 */
export function alwaysBlocked(address: string): boolean {
  const ip = plainAddress(address);
  const family = isIP(ip);
  if (family === 4) {
    const [a, b] = ipv4Head(ip);
    return a === 0 || a === 127 || (a === 169 && b === 254) || a >= 224 || ip === ALIBABA_METADATA;
  }
  const groups = family === 6 ? groupsOf(ip) : null;
  if (!groups) return true;
  return linkLocal(groups[0]) || multicast(groups[0]) || isAwsMetadata(groups);
}
