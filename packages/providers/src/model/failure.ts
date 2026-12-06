/** What a provider had reported or sent when its stream failed. */
export interface PartialUsage {
  /** From the start-of-stream event; null when the stream died before it. */
  inputTokens: number | null;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Of `cacheWriteTokens`, those written to the 1-hour cache. */
  cacheWriteLongTokens?: number;
  /** Output tokens the provider reported so far, or null when it reported none. */
  outputTokens: number | null;
  /** Characters of output received (text and tool input), for a local estimate. */
  outputChars: number;
}

/** A provider's failure. `retryable` drives the outbox's retries (rate limits, overload, network). */
export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly retryable: boolean,
    public readonly status?: number,
    /** Set when it failed mid-stream, so the gateway can bill what was used. */
    public partial?: PartialUsage,
    /** The provider's own words, when it gave any. */
    public said?: string,
  ) {
    super(message);
    this.name = "ProviderError";
  }
  /** Who answered, by the name people know. The gateway sets it, since one adapter serves several providers. */
  provider?: string;
  /** The call was on the server's own key: the person has nothing to fix. */
  platformKey?: boolean;
}

/** What a provider's failure comes down to, for the words and the way out people are given. */
export type ProviderCause =
  | "no_credit"
  | "invalid_key"
  | "no_access"
  | "model_unavailable"
  | "rate_limit"
  | "down"
  | "timeout"
  | "unreachable";

/** How providers word each cause. */
const WORDING = {
  noCredit:
    /no prepaid credit|insufficient[ _](?:credits?|quota|balance|funds)|credit balance|requires more credits|exceeded your current quota|key limit exceeded|quota used up|api usage limits|billing (?:hard )?limit/i,
  badKey: /invalid (?:x-)?(?:provider )?api[ _-]?key|incorrect api key|api key not valid/i,
  noModel:
    /not a valid model|model[_ ]not[_ ]found|no endpoints found|no allowed providers|model .{0,80}does not exist/i,
  moderation: /moderation|flagged/i,
  rateLimit: /rate.?limit|too many requests/i,
  timeout: /timed? ?out/i,
  overloaded: /overloaded/i,
  unreachable: /could not reach/,
};

/**
 * The cause a failure's status and words name, or null. For credit the words count first: OpenAI says it on a 429,
 * Claude on a 400 and OpenRouter on a 403 (a key's own limit).
 */
export function providerCause(error: Pick<ProviderError, "status" | "message" | "said">): ProviderCause | null {
  const status = error.status ?? 0;
  const words = `${error.said ?? ""} ${error.message}`;
  if (status === 402 || WORDING.noCredit.test(words)) return "no_credit";
  if (status === 401 || WORDING.badKey.test(words)) return "invalid_key";
  if (status === 404 || WORDING.noModel.test(words)) return "model_unavailable";
  // OpenRouter's 403 is also its moderation refusing the text: no key fixes that, and its words say why.
  if (status === 403) return WORDING.moderation.test(words) ? null : "no_access";
  if (status === 429 || WORDING.rateLimit.test(words)) return "rate_limit";
  if (status === 408 || status === 504 || status === 524 || WORDING.timeout.test(words)) return "timeout";
  if (status >= 500 || WORDING.overloaded.test(words)) return "down";
  return WORDING.unreachable.test(words) ? "unreachable" : null;
}

/** Words that say the refusal is about the output cap. */
const ABOUT_OUTPUT_CAP =
  /max(?:imum)?[_ ]?(?:completion|output|new)?[_ ]?tokens|(?:completion|output) tokens|in the completion/i;
/** A number standing alone, never part of a model id (`claude-opus-4-20250514`), a version or a request id. */
const LONE_NUMBER = /(?<![\w.-])\d{1,3}(?:,\d{3}){1,4}(?![\w-])|(?<![\w.-])\d{1,12}(?![\w-])/g;

/** The numbers below `asked` in a refusal's words that could be a limit (64 and up, and not the status itself). */
function limitsIn(words: string, asked: number, status: number | undefined): Set<number> {
  const found = new Set<number>();
  for (const match of words.matchAll(LONE_NUMBER)) {
    const value = Number(match[0].replaceAll(",", ""));
    if (value >= 64 && value < asked && value !== status) found.add(value);
  }
  return found;
}

/**
 * A provider refusing the output cap asked for (`asked`) before anything streamed: the cap to send again, and the one
 * to remember for that key and model (null: none); null when the refusal is about something else. The numbers below
 * `asked` in its words tell. One alone is the limit ("supports at most 16384 completion tokens", "the valid range of
 * max_tokens is [1, 8192]", "65536 > 64000, which is the maximum", "to 65537 (exclusive)"). Several are a window and
 * what fills it ("maximum context length is 32768 tokens ... 6000 in the messages"): the window less the rest now, and
 * at least a quarter of the window remembered, since that limit moves with the prompt. No number: half of `asked`,
 * never remembered.
 */
export function outputCapRefusal(
  error: Pick<ProviderError, "status" | "message" | "said" | "partial">,
  asked: number,
): { retry: number; learn: number | null } | null {
  if (error.partial) return null;
  if (![400, 413, 422].includes(error.status ?? 0)) return null;
  // Cut short first: a provider's words are no input to scan in quadratic time. "N (exclusive)" means N - 1.
  const words = `${error.said ?? ""} ${error.message}`
    .slice(0, 2000)
    .replace(/(?<!\d)(\d{1,12}) ?\(exclusive\)/gi, (_, n) => `${Number(n) - 1}`);
  if (!ABOUT_OUTPUT_CAP.test(words)) return null;
  const limits = limitsIn(words, asked, error.status);
  if (limits.size === 0) return { retry: Math.floor(asked / 2), learn: null };
  const largest = Math.max(...limits);
  if (limits.size === 1) return { retry: largest, learn: largest };
  let rest = 0;
  for (const value of limits) rest += value;
  const room = largest - (rest - largest);
  if (room <= 0) return null;
  return { retry: room, learn: Math.max(room, Math.floor(largest / 4)) };
}

/** A provider's words on one line, short enough to show. */
export const shortSaid = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 300);

/**
 * A 403, with the provider's words when it gave any: a key without rights and a project that doesn't offer one model
 * are both 403s, and only the words tell them apart (`keyRefusalOf`).
 */
export function deniedError(code?: string | null, said = ""): ProviderError {
  const label = ["403", code].filter(Boolean).join(" ");
  const detail = said ? ` (${label}): ${said}` : "";
  return new ProviderError(`provider denied access${detail}`, false, 403, undefined, said || undefined);
}
