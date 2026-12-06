import OpenAI from "openai";
import { imageBlockedError } from "../images";
import { deniedError, ProviderError, shortSaid } from "../types";

type ApiError = InstanceType<typeof OpenAI.APIError>;

/**
 * The words inside an upstream's raw error, as OpenRouter forwards it in `metadata.raw`. Plain text is kept as is; a
 * JSON body gives only its message, and any other body or page gives nothing, because a validation error can echo the
 * request back, system prompt included.
 */
function rawWords(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const looksStructured = /^\s*[{[<]/.test(raw);
  if (!looksStructured) return raw;
  let parsed: { message?: unknown; error?: { message?: unknown } } | null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return "";
  }
  const found = parsed?.error?.message ?? parsed?.message;
  return typeof found === "string" ? found : "";
}

/**
 * What an error's body says, cut short. OpenRouter's own message is often only "Provider returned error": the
 * upstream's words in `metadata.raw` come first when there are any.
 */
export function saidIn(error: ApiError): string | undefined {
  const body = error.error as { message?: unknown; metadata?: { raw?: unknown } } | undefined;
  const own = typeof body?.message === "string" ? body.message : "";
  const words = rawWords(body?.metadata?.raw) || own;
  return shortSaid(words) || undefined;
}

/**
 * A failure inside a stream comes as a bare `APIError` with no HTTP status, only its body's `code`: these codes read
 * the way their status would.
 */
const STREAM_CODES: Record<string, () => ProviderError> = {
  rate_limit_exceeded: () => new ProviderError("rate limited by provider", true, 429),
  invalid_api_key: () => new ProviderError("invalid provider API key", false, 401),
  server_error: () => new ProviderError("provider error", true),
};

/** No prepaid credit: a 429 on OpenAI, yet nothing waiting fixes, so it is never retried. */
function noCredit(error: ApiError): ProviderError {
  const said = saidIn(error);
  const detail = said ? `: ${said}` : "";
  return new ProviderError(
    `no prepaid credit left at the provider (429 insufficient_quota)${detail}`,
    false,
    error.status ?? 429,
    undefined,
    said,
  );
}

/** Any other answer the API refused, with its status, its code and its own words. */
function rejected(error: ApiError): ProviderError {
  const said = saidIn(error);
  const label = [error.status ?? "?", error.code].filter(Boolean).join(" ");
  const detail = said ? `: ${said}` : "";
  return new ProviderError(`provider rejected the request (${label})${detail}`, false, error.status, undefined, said);
}

/**
 * An OpenAI SDK failure in the words every adapter shares (OpenRouter's too, which talks through the same SDK). The
 * credit check and a stream's codes come before the SDK's classes, which a status-less error never matches.
 */
export function openAIError(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  if (error instanceof OpenAI.APIError) {
    if (error.code === "insufficient_quota") return noCredit(error);
    const byCode =
      error.status === undefined && error.code && Object.hasOwn(STREAM_CODES, error.code)
        ? STREAM_CODES[error.code]
        : undefined;
    if (byCode) return byCode();
    if (error instanceof OpenAI.RateLimitError) return new ProviderError("rate limited by provider", true, 429);
    if (error instanceof OpenAI.AuthenticationError) return new ProviderError("invalid provider API key", false, 401);
    if (error instanceof OpenAI.PermissionDeniedError) return deniedError(error.code, saidIn(error));
    if (error instanceof OpenAI.InternalServerError) return new ProviderError("provider error", true, error.status);
    // The timeout is a kind of connection error: it is asked first.
    if (error instanceof OpenAI.APIConnectionTimeoutError) return new ProviderError("provider timed out", true);
    if (error instanceof OpenAI.APIConnectionError) return new ProviderError("could not reach provider", true);
    if (error instanceof OpenAI.APIUserAbortError) return new ProviderError("request aborted", false);
    return rejected(error);
  }
  if (error instanceof OpenAI.OpenAIError || error instanceof SyntaxError) {
    return new ProviderError(`could not read the model's reply: ${error.message}`, true);
  }
  return new ProviderError(error instanceof Error ? error.message : String(error), false);
}

/** A 400 about reasoning summaries, sent to an organization OpenAI hasn't verified for them. */
export function refusesSummary(error: unknown): boolean {
  return error instanceof OpenAI.BadRequestError && /summar|verif/i.test(error.message);
}

/** GPT Image's own refusal, in the API's codes or in its words. */
const DRAWING_REFUSED =
  /moderation_blocked|content_policy_violation|safety system|content policy|image_generation_user_error/i;

/** An Images API failure: a prompt the moderation refused is `imageBlockedError`, the rest as any other call. */
export function imageError(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  if (error instanceof OpenAI.APIError && error.status === 400) {
    const said = saidIn(error);
    const signals = `${error.code ?? ""} ${said ?? ""}`;
    if (DRAWING_REFUSED.test(signals)) return imageBlockedError(said);
  }
  return openAIError(error);
}
