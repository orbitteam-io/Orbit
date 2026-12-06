/** Google's failures in the words the other adapters use, and which of its codes mean what. */
import { deniedError, ProviderError, shortSaid } from "../types";

/** Codes of a reply Google withheld: the model's answer was refused. */
const BLOCKED_CODES = new Set([
  "safety",
  "recitation",
  "language",
  "prohibited_content",
  "spii",
  "blocklist",
  "content_blocked",
]);

/**
 * Codes another attempt can fix: overload and timeouts, plus a tool call the model sampled badly (unreadable,
 * undeclared, or too many), which a new sample rarely repeats. `missing_thought_signature` is not here: it comes from
 * our own request.
 */
const RETRY_CODES = new Set([
  "api_error",
  "service_unavailable",
  "deadline_exceeded",
  "gateway_timeout",
  "bad_gateway",
  "internal_server_error",
  "aborted",
  "malformed_function_call",
  "malformed_tool_call",
  "unexpected_tool_call",
  "too_many_tool_calls",
]);

export function isBlocked(code: string | undefined): boolean {
  return code !== undefined && BLOCKED_CODES.has(code);
}

export type GoogleError = { code?: string; message?: string };

/** A failure from Google's HTTP status and/or error code. */
export function errorOf(status: number | undefined, code: string | undefined, message?: string): ProviderError {
  const said = message ? shortSaid(message) : "";
  if (status === 401 || code === "authentication") return new ProviderError("invalid provider API key", false, 401);
  if (status === 402 || code === "payment_required") {
    return new ProviderError("no prepaid credit left at the provider", false, 402);
  }
  if (status === 403 || code === "permission_denied") return deniedError(code, said);
  if (code === "quota_exceeded") return new ProviderError("daily quota used up at the provider", false, 429);
  const limited = status === 429 || status === 408 || code === "rate_limit_exceeded" || code === "too_many_requests";
  if (limited) return new ProviderError("rate limited by provider", true, status ?? 429);
  if ((status ?? 0) >= 500 || (code !== undefined && code !== "" && RETRY_CODES.has(code))) {
    return new ProviderError("provider error", true, status);
  }
  const why = [status, code].filter(Boolean).join(" ") || "?";
  return new ProviderError(
    `provider rejected the request (${why})${said ? `: ${said}` : ""}`,
    false,
    status,
    undefined,
    said || undefined,
  );
}
