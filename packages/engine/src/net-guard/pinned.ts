import { lookup } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import { isBlockedAddress } from "./addresses";
import { isPublicHostName } from "./names";

/** An address with its family, as `lookup` gives it. */
export interface FoundAddress {
  address: string;
  family: number;
}

/** Every address a host resolves to, with its family (injected in tests). */
export type ResolveAddresses = (host: string) => Promise<FoundAddress[]>;

export const resolveAddresses: ResolveAddresses = (host) => lookup(host, { all: true, verbatim: true });

/** The address a socket is pinned to: IPv4 first, since one address goes with no fallback and a server without IPv6 would hang on an AAAA one. */
export const pinnedOf = (addresses: FoundAddress[]) =>
  addresses.find((found) => found.family === 4) ?? (addresses[0] as FoundAddress);

/**
 * The `lookup` an https request connects through: always the one address checked before. Bun's client asks with
 * `all: true` and sorts what comes back, so that form gets an array; the three-argument form throws
 * "results.sort is not a function" there and fails every fetch.
 */
export function pinnedLookup(address: string, family: number) {
  return (
    _host: string,
    options: { all?: boolean } | undefined,
    callback: (error: Error | null, address: string | FoundAddress[], family?: number) => void,
  ) => {
    if (options?.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
}

/** What `fetchPublicDocument` hands back: the body and its content type, never a redirect. */
export interface PublicDocument {
  body: Buffer;
  contentType: string | undefined;
}

/** The answer's status as the reason it isn't read, or null for a 2xx. */
function statusRefusal(status: number): string | null {
  if (status >= 200 && status < 300) return null;
  return status >= 300 && status < 400 ? "redirect_forbidden" : "fetch_failed";
}

/**
 * GETs a document from a public https address someone else named (an OAuth app's metadata document): every address
 * the name resolves to must be public, the socket connects to one of them (`pinnedOf`), no redirect is followed, and
 * the time and the size are capped. Throws an Error whose message is a short reason.
 */
export async function fetchPublicDocument(
  url: URL,
  options: { maxBytes: number; timeoutMs: number; resolve?: ResolveAddresses },
): Promise<PublicDocument> {
  const { request } = await import("node:https");
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("not_https");
  const host = url.hostname.toLowerCase();
  if (!isPublicHostName(host)) throw new Error("host_forbidden");
  const addresses = await (options.resolve ?? resolveAddresses)(host);
  if (addresses.length === 0 || addresses.some((found) => isBlockedAddress(found.address))) {
    throw new Error("address_forbidden");
  }
  const pinned = pinnedOf(addresses);
  return new Promise<PublicDocument>((resolveDocument, reject) => {
    let settled = false;
    const settle = () => {
      if (settled) return false;
      settled = true;
      clearTimeout(timer);
      return true;
    };
    const fail = (error: Error) => {
      if (settle()) reject(error);
    };
    const read = (answer: IncomingMessage) => {
      const refusal = statusRefusal(answer.statusCode ?? 0);
      if (refusal) {
        answer.resume();
        req.destroy(new Error(refusal));
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      answer.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > options.maxBytes) req.destroy(new Error("too_large"));
        else chunks.push(chunk);
      });
      answer.on("end", () => {
        if (!settle()) return;
        const type = answer.headers["content-type"];
        resolveDocument({ body: Buffer.concat(chunks), contentType: Array.isArray(type) ? type[0] : type });
      });
      answer.on("error", fail);
    };
    const req = request(
      {
        protocol: "https:",
        hostname: host,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        servername: host,
        headers: { accept: "application/json", "user-agent": "Orbit" },
        lookup: pinnedLookup(pinned.address, pinned.family) as never,
      },
      read,
    );
    const timer = setTimeout(() => req.destroy(new Error("timeout")), options.timeoutMs);
    req.on("error", fail);
    req.end();
  });
}
