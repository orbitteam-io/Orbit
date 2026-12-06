/** How the SDK's failures and stop reasons read in Orbit's terms. */
import Anthropic from "@anthropic-ai/sdk";
import { deniedError, ProviderError, type StopReason, shortSaid } from "../types";

const KNOWN_STOPS = new Set<StopReason>(["end_turn", "max_tokens", "refusal", "tool_use"]);

export function mapStopReason(reason: string | null): StopReason {
  return reason !== null && KNOWN_STOPS.has(reason as StopReason) ? (reason as StopReason) : "other";
}

/**
 * A 400 about the thinking that was sent back (a signature it cannot verify, a block out of place). The same call
 * without thinking is worth trying.
 */
export function refusesThinking(error: unknown): boolean {
  return error instanceof Anthropic.BadRequestError && /thinking|signature/i.test(error.message);
}

/** The API's own words about a refused request, shortened; undefined when it gave none. */
function apiWords(error: InstanceType<typeof Anthropic.APIError>): string | undefined {
  const message = (error.error as { error?: { message?: unknown } } | undefined)?.error?.message;
  if (typeof message !== "string") return undefined;
  return shortSaid(message) || undefined;
}

/** Any failure as a `ProviderError`, with whether retrying could help. The checks go from most to least specific. */
export function toProviderError(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  if (error instanceof Anthropic.RateLimitError) return new ProviderError("rate limited by provider", true, 429);
  if (error instanceof Anthropic.AuthenticationError) return new ProviderError("invalid provider API key", false, 401);
  if (error instanceof Anthropic.PermissionDeniedError) return deniedError(error.type, apiWords(error));
  if (error instanceof Anthropic.InternalServerError) return new ProviderError("provider error", true, error.status);
  if (error instanceof Anthropic.APIConnectionTimeoutError) return new ProviderError("provider timed out", true);
  if (error instanceof Anthropic.APIConnectionError) return new ProviderError("could not reach provider", true);
  if (error instanceof Anthropic.APIUserAbortError) return new ProviderError("request aborted", false);
  if (error instanceof Anthropic.APIError) return fromApiError(error);
  // With eager input streaming, a tool's input can arrive as JSON that does not parse; another turn fixes it.
  if (error instanceof Anthropic.AnthropicError || error instanceof SyntaxError) {
    return new ProviderError(`could not read the model's reply: ${error.message}`, true);
  }
  return new ProviderError(error instanceof Error ? error.message : String(error), false);
}

function fromApiError(error: InstanceType<typeof Anthropic.APIError>): ProviderError {
  const { status } = error;
  const said = apiWords(error);
  // A stream that broke with no status, type or words: the request had been accepted, so nothing says it was refused.
  if (status === undefined && !said && !error.type) return new ProviderError("provider error", true);
  const what = [status ?? "?", error.type].filter(Boolean).join(" ");
  const message = `provider rejected the request (${what})${said ? `: ${said}` : ""}`;
  // 529 is "overloaded": worth another try.
  return new ProviderError(message, status === 529, status, undefined, said);
}
