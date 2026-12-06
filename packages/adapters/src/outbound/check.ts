/** Whether an agent may open an address on its own (ADR 0117). */

import { decodeQuery, normalizeUrl } from "./addresses";
import { KEY_SHAPES, PRIVATE_KEY, replaceShapes, SIGNED_SHAPES } from "./key-shapes";
import type { TextPrints } from "./text-prints";

export type OutboundCode = "outbound.private_text" | "outbound.credential" | "outbound.long";

export const OUTBOUND_MESSAGES: Record<OutboundCode, string> = {
  "outbound.private_text":
    "This address carries text this run read from private data. Addresses can't carry it. To look something up use web_search, or open the link as it appeared.",
  "outbound.credential": "An address can't carry a key.",
  "outbound.long":
    "This address is too long to open by itself. Open it from a search result or a link, or use web_search.",
};

/** Longest text an address may carry for its server. */
const LONGEST_CARRIED = 512;
/** Longest piece of a path. */
const LONGEST_SEGMENT = 200;

/** What an address hands its server: query values and the fragment, decoded, joined by spaces. */
function carriedText(address: URL): string {
  const parts = [...address.searchParams.values(), decodeQuery(address.hash.slice(1))];
  return parts.filter((part) => part !== "").join(" ");
}

const ANY_KEY = new RegExp(KEY_SHAPES.source);

function refusal(address: URL, privateText: TextPrints | undefined): OutboundCode | null {
  const carried = carriedText(address);
  const everything = `${decodeQuery(address.href)} ${carried}`;
  if (ANY_KEY.test(everything) || PRIVATE_KEY.test(everything)) return "outbound.credential";
  // Signed addresses carry these by design; they pass where the run's reads aren't known.
  if (privateText && replaceShapes(everything, SIGNED_SHAPES, "") !== everything) return "outbound.credential";
  const longPiece = address.pathname.split("/").some((segment) => segment.length > LONGEST_SEGMENT);
  if (carried.length > LONGEST_CARRIED || longPiece) return "outbound.long";
  if (privateText?.copiedIn(carried)) return "outbound.private_text";
  return null;
}

/**
 * Why an agent may not open this address by itself, or null when it may: it carries a key, is long enough to
 * smuggle data out, or copies text the run read from private data. An address that appeared as it is (`seen`,
 * in the conversation or a tool's result) always passes.
 */
export function outboundUrlProblem(
  url: string,
  opts: { seen?: (normalized: string) => boolean; privateText?: TextPrints } = {},
): { code: OutboundCode; message: string } | null {
  let address: URL;
  try {
    address = new URL(url.trim());
  } catch {
    return null;
  }
  const normal = normalizeUrl(url);
  if (normal && opts.seen?.(normal)) return null;
  const code = refusal(address, opts.privateText);
  return code ? { code, message: OUTBOUND_MESSAGES[code] } : null;
}

/** Only the private-text rule of `outboundUrlProblem`: whether the address's query or fragment copies what the run read. */
export function urlCopiesPrivateText(url: string, privateText: TextPrints): boolean {
  try {
    return privateText.copiedIn(carriedText(new URL(url)));
  } catch {
    return false;
  }
}

/**
 * Thrown by a guarded `fetch` for an address it won't connect to: not https, or a host that is or resolves to a
 * private, loopback, link-local or internal address. Adapters given a `fetch` tell it from a network failure by
 * this class (ADR 0144).
 */
export class OutboundAddressError extends Error {
  constructor(message = "This address points to an internal network") {
    super(message);
    this.name = "OutboundAddressError";
  }
}
