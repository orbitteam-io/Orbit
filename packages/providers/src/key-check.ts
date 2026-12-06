import { cheapModelOf } from "./catalog";
import type { ModelRequest, ProviderError } from "./types";

/** Why a key can't think, as a test call shows: refused, out of credit, or not allowed to make calls. */
export type KeyRefusal = "invalid" | "no_credit" | "denied";

/** How providers word no credit and a bad key. Claude says no credit on a 400 and OpenAI on a 429: words count first. */
const SAYS_NO_CREDIT =
  /no prepaid credit|insufficient[ _](?:credits?|quota|balance|funds)|credit balance|requires more credits|exceeded your current quota/i;
const SAYS_BAD_KEY =
  /invalid (?:x-)?(?:provider )?api[ _-]?key|incorrect api key|api[ _]key[ _]not[ _]valid|api_key_invalid/i;

/**
 * What a failed test call says of the key, or null when it says nothing of it: a rate limit, an outage, or a model
 * this key's project doesn't offer (a 403 that names a model).
 */
export function keyRefusalOf(error: Pick<ProviderError, "status" | "message">): KeyRefusal | null {
  const { status, message } = error;
  if (status === 402 || SAYS_NO_CREDIT.test(message)) return "no_credit";
  if (status === 401 || SAYS_BAD_KEY.test(message)) return "invalid";
  if (status === 403 && !/\bmodel/i.test(message)) return "denied";
  return null;
}

/** The provider's own words in a failure the adapters wrote as `what (status code): words`. */
export function keyFailureWords(message: string): string {
  const words = /\): (.+)$/.exec(message);
  return words?.[1] ?? "";
}

/**
 * What a workspace endpoint's model checks say of its key (`options.endpoint.models[].check`, ADR 0146): `ok` once
 * any model answered (`no_tools` is an answer too), `unchecked` before. A `custom` provider has no cheap catalog
 * model to test a key with (`keyCheckRequest`), so its own models are the test.
 */
export function endpointKeyCheck(checks: readonly (string | null | undefined)[]): "ok" | "unchecked" {
  const answered = checks.some((check) => check === "ok" || check === "no_tools");
  return answered ? "ok" : "unchecked";
}

/** The cheapest real call a key can make: one the provider bills, so a key out of credit shows it too. */
export function keyCheckRequest(provider: string, signal: AbortSignal): ModelRequest | null {
  const model = cheapModelOf(provider);
  if (!model) return null;
  const request: ModelRequest = {
    model,
    system: "Answer with one word.",
    messages: [{ role: "user", content: "Say ok." }],
    maxTokens: 16,
    effort: "none",
    signal,
  };
  return request;
}
