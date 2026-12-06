/** Token usage, from a finished message or as far as a stream got before it failed. */
import type { PartialUsage } from "../types";

type ApiUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: { ephemeral_1h_input_tokens?: number | null } | null;
};

/** Writes that went into the one-hour cache, billed apart from five-minute ones. */
function longCacheWrites(usage: Pick<ApiUsage, "cache_creation">): number {
  return usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
}

export function usageOf(usage: ApiUsage) {
  const long = longCacheWrites(usage);
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
    ...(long > 0 ? { cacheWriteLongTokens: long } : {}),
  };
}

export function emptyPartial(): PartialUsage {
  return { inputTokens: null, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: null, outputChars: 0 };
}

/** Records the start-of-stream usage into `partial`. */
export function startUsage(partial: PartialUsage, usage: ApiUsage): void {
  partial.inputTokens = usage.input_tokens;
  partial.cacheReadTokens = usage.cache_read_input_tokens ?? 0;
  partial.cacheWriteTokens = usage.cache_creation_input_tokens ?? 0;
  const long = longCacheWrites(usage);
  if (long > 0) partial.cacheWriteLongTokens = long;
}
