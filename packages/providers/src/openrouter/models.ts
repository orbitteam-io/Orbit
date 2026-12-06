import type { ModelInfo, ModelTier, TokenPrices } from "../catalog";
import { EFFORTS, objectOf, type Raw, stringsOf } from "./address";

/**
 * The good picks, shown first: capable with tools and cheap. Each is a family's `~…-latest` alias, which follows the
 * family's newest model, so the list doesn't age. The tiers are what Automático uses on an OpenRouter key (a
 * workspace can choose others); a pick OpenRouter stops listing is skipped.
 */
export const OPENROUTER_PICKS: readonly {
  id: string;
  tier?: ModelTier;
  recommended?: true;
  cheap?: true;
  router?: true;
}[] = [
  { id: "~z-ai/glm-latest", tier: "medium", recommended: true },
  { id: "~deepseek/deepseek-flash-latest", tier: "small", cheap: true },
  // Fast, with thinking that turns off: the pick for routing and the judge.
  { id: "~openai/gpt-luna-latest", router: true },
  { id: "~anthropic/claude-sonnet-latest", tier: "large" },
  { id: "~deepseek/deepseek-pro-latest" },
  { id: "~google/gemini-flash-latest" },
  { id: "~anthropic/claude-haiku-latest" },
];

/** The rules a listed model must meet: the list is outside data. */
const LISTING = {
  /** Where tool calls go: a model without this endpoint can't run an agent. */
  chatEndpoint: "/api/v1/chat/completions",
  /** `maker/model`, with an optional `~` for an alias that follows a family. */
  idShape: /^~?[a-z0-9][\w.-]*\/[\w.:-]+$/,
  idMax: 100,
  nameMax: 120,
  /** A smaller window can't hold an agent's prompt (instructions, context, tools) and its reply. */
  minContext: 32_000,
  maxModels: 2000,
  /** A price above this (USD per token) is a mistake in the list: the dearest real ones are near 0.0002. */
  maxUsdPerToken: 0.01,
} as const;

type Pricing = Pick<ModelInfo, "prices" | "longContext">;

/** A listed USD-per-token price in nano-USD, rounded up; nothing unless it is a sane number. */
function nanoOf(listed: unknown): number | undefined {
  const usable = typeof listed === "number" || (typeof listed === "string" && listed.trim() !== "");
  if (!usable) return undefined;
  const usd = Number(listed);
  if (!Number.isFinite(usd) || usd < 0 || usd > LISTING.maxUsdPerToken) return undefined;
  // To a pico-USD first, so a decimal such as 0.00000015 isn't pushed up a step by float noise.
  const pico = Math.round(usd * 1e12);
  return Math.ceil(pico / 1000);
}

/** The four prices of a `pricing` object, or nothing when its prompt or completion price isn't sane. */
function fourPrices(pricing: Raw): TokenPrices | undefined {
  const input = nanoOf(pricing.prompt);
  const completion = nanoOf(pricing.completion);
  if (input === undefined || completion === undefined) return undefined;
  return {
    input,
    // Reasoning tokens are billed as output, at the dearer of the two rates.
    output: Math.max(completion, nanoOf(pricing.internal_reasoning) ?? 0),
    cacheRead: nanoOf(pricing.input_cache_read) ?? input,
    cacheWrite: nanoOf(pricing.input_cache_write) ?? input,
  };
}

/** Each price at the higher of two. */
function dearer(a: TokenPrices, b: TokenPrices): TokenPrices {
  return {
    input: Math.max(a.input, b.input),
    output: Math.max(a.output, b.output),
    cacheRead: Math.max(a.cacheRead, b.cacheRead),
    cacheWrite: Math.max(a.cacheWrite, b.cacheWrite),
  };
}

/** Prices with their long-prompt tier, which never costs less than the base. */
function withLong(prices: TokenPrices, long: ModelInfo["longContext"]): Pricing {
  if (!long) return { prices };
  return { prices, longContext: { ...long, prices: dearer(long.prices, prices) } };
}

/** An override that starts at a prompt size (and at no time of day): its first token count, else nothing. */
function longFrom(override: Raw): number | undefined {
  const timed = "utc_days" in override || "utc_start" in override || "utc_end" in override;
  const from = override.min_prompt_tokens;
  if (timed || typeof from !== "number" || !Number.isInteger(from) || from <= 0) return undefined;
  return from;
}

/**
 * A model's prices, erring high. An override for long prompts becomes `longContext` (at the lowest threshold, with
 * the dearest prices); any other kind (a time of day, some weekdays) is folded into the base, price by price.
 */
function pricingOf(model: Raw): Pricing | undefined {
  const pricing = objectOf(model.pricing);
  if (!pricing) return undefined;
  let prices = fourPrices(pricing);
  if (!prices) return undefined;
  let long: ModelInfo["longContext"];
  const overrides = Array.isArray(pricing.overrides) ? pricing.overrides : [];
  for (const entry of overrides) {
    const override = objectOf(entry);
    const there = override && fourPrices({ ...pricing, ...override });
    if (!override || !there) continue;
    const from = longFrom(override);
    if (from === undefined) {
      prices = dearer(prices, there);
      continue;
    }
    // OpenRouter's override starts at `min_prompt_tokens`; ours applies above `aboveInputTokens`.
    const above = Math.min(long?.aboveInputTokens ?? from - 1, from - 1);
    long = { aboveInputTokens: above, prices: long ? dearer(long.prices, there) : there };
  }
  return withLong(prices, long);
}

/** The model's reasoning as the catalog keeps it: which efforts, whether it can stop thinking, and how little. */
function thinkingOf(model: Raw): Partial<ModelInfo> {
  const reasoning = objectOf(model.reasoning);
  const listed = reasoning?.supported_efforts;
  // `null` means every effort; no list, no effort to choose (thinking may still turn off unless it is mandatory).
  let efforts: (typeof EFFORTS)[number][] = [];
  if (listed === null) efforts = [...EFFORTS];
  else if (Array.isArray(listed)) efforts = EFFORTS.filter((effort) => listed.includes(effort));
  const mandatory = reasoning?.mandatory === true;
  const weakest = efforts.filter((effort) => effort !== "none").at(-1);
  const out: Partial<ModelInfo> = {};
  if (efforts.length > 0) out.reasoning = true;
  if (Array.isArray(listed)) out.efforts = efforts;
  if (reasoning && !mandatory) out.leastThinking = "off";
  if (mandatory && weakest === "minimal") out.leastThinking = "minimal";
  return out;
}

/** Whether a listed entry is one an agent can use: its id, name, window, endpoint, tools and text answers. */
function usable(model: Raw): boolean {
  const { id, name, context_length: window } = model;
  if (typeof id !== "string" || id.length > LISTING.idMax || !LISTING.idShape.test(id)) return false;
  if (id.startsWith("openrouter/")) return false;
  if (typeof name !== "string" || !name.trim() || name.length > LISTING.nameMax) return false;
  if (typeof window !== "number" || !Number.isInteger(window) || window < LISTING.minContext) return false;
  if (!stringsOf(model.endpoints).includes(LISTING.chatEndpoint)) return false;
  if (!stringsOf(model.supported_parameters).includes("tools")) return false;
  return stringsOf(objectOf(model.architecture)?.output_modalities).includes("text");
}

/** An alias bills at the model it points to: the dearer of the two stands for it. */
function aliasPricing(own: Pricing, model: Raw, byId: Map<string, Raw>): Pricing {
  const slug = objectOf(model.alias_target)?.slug;
  const target = typeof slug === "string" ? byId.get(slug) : undefined;
  const targets = target && pricingOf(target);
  if (!targets) return own;
  const prices = dearer(own.prices, targets.prices);
  return withLong(prices, own.longContext ?? targets.longContext);
}

/**
 * OpenRouter's model list (`GET /api/v1/models`) as catalog entries: only models that call tools over Chat
 * Completions and answer in text, with a known price, a window of at least 32K tokens and an id and name that look
 * right. The good picks first, in their order, then the rest in the list's.
 */
export function parseOpenRouterModels(body: unknown): Record<string, ModelInfo> {
  const data = objectOf(body)?.data;
  const listed: Raw[] = [];
  for (const entry of Array.isArray(data) ? data : []) {
    const model = objectOf(entry);
    if (model) listed.push(model);
  }
  const byId = new Map<string, Raw>();
  for (const model of listed) if (typeof model.id === "string") byId.set(model.id, model);
  const picks = new Map(OPENROUTER_PICKS.map((pick, order) => [pick.id, { ...pick, order }]));

  const kept: { id: string; info: ModelInfo; order: number }[] = [];
  for (const model of listed) {
    if (kept.length >= LISTING.maxModels) break;
    if (!usable(model)) continue;
    const own = pricingOf(model);
    if (!own) continue;
    const id = model.id as string;
    const window = model.context_length as number;
    const structured = stringsOf(model.supported_parameters).includes("structured_outputs");
    const maxOut = objectOf(model.top_provider)?.max_completion_tokens;
    const pick = picks.get(id);
    const info: ModelInfo = {
      provider: "openrouter",
      // People know Anthropic's models by Claude's name: "Claude Sonnet 5.5", as the catalog names them.
      label: (model.name as string).trim().replace(/^Anthropic: /, ""),
      ...aliasPricing(own, model, byId),
      contextWindow: window,
      ...(typeof maxOut === "number" && Number.isInteger(maxOut) && maxOut > 0 ? { maxOutputTokens: maxOut } : {}),
      serverSideFallback: false,
      ...thinkingOf(model),
      ...(structured ? {} : { structuredOutput: false as const }),
      pick: pick !== undefined,
      ...(pick?.tier ? { tier: pick.tier } : {}),
      ...(pick?.recommended ? { recommended: true } : {}),
      // Routing, the judge and summaries answer through a schema.
      ...(pick?.cheap && structured ? { cheap: true } : {}),
      ...(pick?.router && structured ? { router: true } : {}),
    };
    kept.push({ id, info, order: pick?.order ?? OPENROUTER_PICKS.length });
  }
  // A stable sort keeps the rest in the list's own order (the most popular first).
  kept.sort((a, b) => a.order - b.order);
  return Object.fromEntries(kept.map(({ id, info }) => [id, info]));
}
