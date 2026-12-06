import OpenAI from "openai";
import { openAIError, saidIn } from "../openai/errors";
import { deniedError, ProviderError } from "../types";

/** A failure by its status: the HTTP one, or the code of an error inside a stream (which came with HTTP 200). */
export function statusError(status: number | undefined, said = ""): ProviderError {
  switch (status) {
    case 401:
      return new ProviderError("invalid provider API key", false, 401);
    case 402:
      return new ProviderError("no prepaid credit left at the provider", false, 402);
    case 403:
      return deniedError(null, said);
    case 429:
      return new ProviderError("rate limited by provider", true, 429);
  }
  if (status === undefined || status === 408 || status >= 500) return new ProviderError("provider error", true, status);
  const detail = said ? `: ${said}` : "";
  return new ProviderError(`provider rejected the request (${status})${detail}`, false, status);
}

/**
 * A chat call's failure. Network and abort errors read as OpenAI's do. A workspace's own endpoint (`compatible`)
 * keeps the server's message, which its admin reads to fix it (a model name, a missing feature).
 */
export function routerError(error: unknown, compatible: boolean): ProviderError {
  if (error instanceof OpenAI.APIConnectionError || error instanceof OpenAI.APIUserAbortError) {
    return openAIError(error);
  }
  if (!(error instanceof OpenAI.APIError)) return openAIError(error);
  const status = error.status ?? (Number(error.code) || undefined);
  const said = saidIn(error);
  if (compatible && error.message) {
    const base = statusError(status);
    const message = `${base.message}: ${error.message.slice(0, 300)}`;
    return new ProviderError(message, base.retryable, base.status, undefined, said);
  }
  const mapped = statusError(status, said);
  mapped.said = said;
  return mapped;
}
