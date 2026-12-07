import type { IncomingMessage } from "node:http";
import type { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { OutboundAddressError } from "@cyryx-orbit/adapters";
import { allowListSet, internalNameRefused, privateOutboundOn, refusedAddress } from "./allowed";
import { hostOf, type ResolveHost } from "./checks";
import { type FoundAddress, pinnedLookup, pinnedOf, type ResolveAddresses, resolveAddresses } from "./pinned";

/** A request's body as bytes: strings, bytes and form parameters, the bodies this fetch sends. */
function bodyBytes(body: RequestInit["body"]): Uint8Array | null {
  if (body === undefined || body === null) return null;
  if (typeof body === "string" || body instanceof URLSearchParams) return new TextEncoder().encode(body.toString());
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  throw new TypeError("This request body isn't supported here");
}

const urlOf = (input: string | URL | Request) =>
  new URL(typeof input === "string" || input instanceof URL ? input : input.url);

const aborted = (signal: AbortSignal | undefined) =>
  signal?.reason ?? new DOMException("The operation was aborted.", "AbortError");

/** The address the socket goes to: the host itself when it is one, else one the name resolves to, all of them checked. */
async function addressFor(host: string, resolve: ResolveAddresses): Promise<FoundAddress> {
  const family = isIP(host);
  if (family) {
    if (refusedAddress(host, host)) throw new OutboundAddressError();
    return { address: host, family };
  }
  let addresses: FoundAddress[];
  try {
    addresses = await resolve(host);
  } catch {
    throw new TypeError(`Couldn't find ${host}`);
  }
  if (addresses.length === 0) throw new TypeError(`Couldn't find ${host}`);
  if (addresses.some((found) => refusedAddress(found.address, host))) throw new OutboundAddressError();
  return pinnedOf(addresses);
}

/** The answer's headers, a repeated one appended once per value. */
function headersOf(answer: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(answer.headers)) {
    if (value === undefined) continue;
    for (const each of Array.isArray(value) ? value : [value]) headers.append(name, each);
  }
  return headers;
}

/** The answer's body, pulled as the reader reads: a caller that stops reading (a capped body) stops the socket too. */
const bodyOf = (answer: IncomingMessage) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      answer.on("data", (chunk: Buffer) => {
        controller.enqueue(new Uint8Array(chunk));
        if ((controller.desiredSize ?? 0) <= 0) answer.pause();
      });
      answer.on("end", () => controller.close());
      answer.on("error", (error) => controller.error(error));
    },
    pull() {
      answer.resume();
    },
    cancel() {
      answer.destroy();
    },
  });

/** Statuses whose answer has no body. */
const NO_BODY = new Set([204, 205, 304]);

/**
 * A `fetch` for hosts people type (a self-hosted password manager's server, ADR 0144), with `assertPublicHttpsUrl`'s
 * checks made on every request, at connect time: https only, no user or password in the address, no internal name,
 * and every address the host resolves to public (not private, loopback, link-local, metadata, CGNAT or reserved). The
 * socket connects to one of those addresses (IPv4 first, `pinnedLookup`), never to the name resolved again, so a
 * name that changes after the check (DNS rebinding) can't move it. A redirect is never followed: it fails as with
 * `redirect: "error"`, or comes back as the 3xx answer itself with `redirect: "manual"`. A refused address throws
 * `OutboundAddressError`, which callers tell from a network failure (a `TypeError`, as `fetch` throws); `signal`
 * aborts the request. Bodies: strings, bytes and form parameters.
 */
export function publicHttpsFetch(
  options: { resolve?: ResolveAddresses; request?: typeof httpsRequest } = {},
): typeof fetch {
  const resolve = options.resolve ?? resolveAddresses;
  const guarded = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = urlOf(input);
    if (url.protocol !== "https:" || url.username || url.password) {
      throw new OutboundAddressError("Only https:// addresses without a user or password");
    }
    const host = hostOf(url);
    if (internalNameRefused(host)) throw new OutboundAddressError();
    const pinned = await addressFor(host, resolve);
    const body = bodyBytes(init.body);
    // node:https sends no User-Agent where `fetch` does, and some hosts redirect a request without one to an
    // "unsupported browser" page (Meta's OAuth metadata at www.facebook.com).
    const headers: Record<string, string> = { "user-agent": "Orbit" };
    new Headers(init.headers).forEach((value, name) => {
      headers[name] = value;
    });
    if (body) headers["content-length"] = String(body.byteLength);
    const signal = init.signal ?? undefined;
    if (signal?.aborted) throw aborted(signal);
    const send = options.request ?? (await import("node:https")).request;
    return new Promise<Response>((resolveResponse, reject) => {
      const req = send(
        {
          protocol: "https:",
          hostname: host,
          port: url.port || 443,
          path: `${url.pathname}${url.search}`,
          method: (init.method ?? "GET").toUpperCase(),
          // The name the certificate is checked against, though the socket goes to the pinned address.
          ...(isIP(host) ? {} : { servername: host }),
          headers,
          lookup: pinnedLookup(pinned.address, pinned.family) as never,
        },
        (answer) => {
          const status = answer.statusCode ?? 0;
          if (status >= 300 && status < 400 && init.redirect !== "manual") {
            answer.resume();
            req.destroy();
            reject(new TypeError("A redirect isn't followed for this address"));
            return;
          }
          const headers = headersOf(answer);
          // Made even when the answer has no body: its first pull resumes the answer, so it ends and frees the socket.
          const stream = bodyOf(answer);
          resolveResponse(new Response(NO_BODY.has(status) ? null : stream, { status, headers }));
        },
      );
      const onAbort = () => req.destroy(aborted(signal));
      signal?.addEventListener("abort", onAbort, { once: true });
      req.on("close", () => signal?.removeEventListener("abort", onAbort));
      req.on("error", (error) =>
        reject(error instanceof DOMException || error?.name === "AbortError" ? error : new TypeError(error.message)),
      );
      req.end(body ?? undefined);
    });
  };
  return guarded as typeof fetch;
}

/** Same-origin redirects followed, at most. */
const MOST_OWN_REDIRECTS = 3;

/**
 * The `fetch` for an address a workspace's people, agents or connected servers named (a custom MCP server and its
 * token endpoint, the workspace's own bucket, a page an agent reads), never for one the operator set by env:
 * `publicHttpsFetch`, so the address is checked and pinned at every request, not only when it was saved, unless
 * `allowPrivateOutbound` is on and `allowOutbound` named nothing. `ownRedirects` follows a 307 or 308 that stays on
 * the same origin (a trailing slash, a moved path), each hop checked and pinned again: what the request carries never
 * leaves the host it was meant for.
 */
export function outboundFetch(
  options: { resolveHost?: ResolveHost; ownRedirects?: boolean; request?: typeof httpsRequest } = {},
): typeof fetch {
  // With an allow-list set, the private addresses it lets through are only safe pinned and checked at connect time
  // (DNS rebinding onto a metadata address), so the plain fetch is never used then.
  if (privateOutboundOn() && !allowListSet()) return fetch;
  const { resolveHost } = options;
  const pinned = publicHttpsFetch({
    request: options.request,
    ...(resolveHost
      ? { resolve: async (host) => (await resolveHost(host)).map((address) => ({ address, family: isIP(address) })) }
      : {}),
  });
  if (!options.ownRedirects) return pinned;
  const following = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    let at = urlOf(input);
    for (let hop = 0; ; hop++) {
      const answer = await pinned(at, { ...init, redirect: "manual" });
      const location = answer.headers.get("location");
      const own = answer.status === 307 || answer.status === 308;
      if (!own || !location || hop >= MOST_OWN_REDIRECTS) return answer;
      const next = new URL(location, at);
      if (next.origin !== at.origin) return answer;
      await answer.body?.cancel();
      at = next;
    }
  };
  return following as typeof fetch;
}
