/**
 * Outbound connections to addresses people and agents name, kept off internal networks (SSRF): which addresses are
 * blocked (`net-guard/addresses.ts`), what the operator lets through (`allowed.ts`), host names (`names.ts`), the
 * checks before connecting (`checks.ts`), a document fetched pinned to its checked address (`pinned.ts`) and the
 * guarded fetches (`fetch.ts`).
 */
export { isBlockedAddress } from "./net-guard/addresses";
export { allowOutbound, allowPrivateOutbound } from "./net-guard/allowed";
export {
  assertPublicHttpsUrl,
  internalAddress,
  publicHostAddress,
  type ResolveHost,
  resolveHostDns,
} from "./net-guard/checks";
export { outboundFetch, publicHttpsFetch } from "./net-guard/fetch";
export { isPublicHostName, normalizeHost } from "./net-guard/names";
export {
  fetchPublicDocument,
  type PublicDocument,
  pinnedLookup,
  type ResolveAddresses,
} from "./net-guard/pinned";
