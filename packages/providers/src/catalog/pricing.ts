import type { ModelUsage } from "../types";
import type { ModelInfo, TokenPrices } from "./info";
import { modelInfo } from "./registry";

/** A 1-hour cache write's price, in times the input price (Anthropic's longer TTL; only Claude is asked for one). */
export const LONG_CACHE_WRITE = 2;

/** We never make a call we can't price: an id outside the catalog throws. */
function pricedModel(model: string): ModelInfo {
  const info = modelInfo(model);
  if (info === undefined) throw new Error(`unknown model ${model}`);
  return info;
}

/** What these tokens cost at these prices. A 1-hour write pays its own rate in place of the 5-minute one. */
function tokensCost(prices: TokenPrices, usage: ModelUsage): number {
  const longWrites = usage.cacheWriteLongTokens ?? 0;
  return (
    usage.inputTokens * prices.input +
    usage.outputTokens * prices.output +
    usage.cacheReadTokens * prices.cacheRead +
    usage.cacheWriteTokens * prices.cacheWrite +
    longWrites * (LONG_CACHE_WRITE * prices.input - prices.cacheWrite)
  );
}

/** Whether `at` falls in one of these UTC hour spans on a weekday. */
function inPeakHours(spans: readonly (readonly [number, number])[], at: Date): boolean {
  const weekday = at.getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  const hour = at.getUTCHours();
  return spans.some(([from, to]) => from <= hour && hour < to);
}

/**
 * The per-token prices of a call made at `at`: introductory ones before their day, off-peak ones outside peak hours.
 * Budget reservations (`maxCostNanoUsd`, `outputTokensWithin`) keep list prices on purpose, so they err high while
 * a lower price lasts.
 */
export function pricesAt(info: ModelInfo, at = new Date()): TokenPrices {
  const { intro, offPeak } = info;
  if (intro && at.getTime() < Date.parse(intro.until)) return intro.prices;
  if (offPeak && !inPeakHours(offPeak.peakHoursUtc, at)) return offPeak.prices;
  return info.prices;
}

/** The prices for a prompt this long: the long-context ones past their threshold, else `fallback`. */
const forPrompt = (info: ModelInfo, promptTokens: number, fallback: TokenPrices) =>
  info.longContext && promptTokens > info.longContext.aboveInputTokens ? info.longContext.prices : fallback;

/** What one call made at `at` cost, in nano-USD. Throws for a model outside the catalog. */
export function costNanoUsd(model: string, usage: ModelUsage, at = new Date()): number {
  const info = pricedModel(model);
  const prompt = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  return tokensCost(forPrompt(info, prompt, pricesAt(info, at)), usage);
}

/**
 * Many calls' tokens summed, at base prices: a sum's prompt says nothing of any one call's, so it never crosses a
 * long-context threshold. Throws for a model outside the catalog.
 */
export function summedCostNanoUsd(model: string, usage: ModelUsage): number {
  return tokensCost(pricedModel(model).prices, usage);
}

/** The dearest rate a prompt token may cost: input, or a cache write (a 1-hour one with `longCache`). */
function dearestPromptRate(prices: TokenPrices, longCache: boolean): number {
  const write = longCache ? Math.max(prices.cacheWrite, LONG_CACHE_WRITE * prices.input) : prices.cacheWrite;
  return Math.max(prices.input, write);
}

/**
 * The most a call may cost, for budget reservations: every prompt token at the dearest rate, every allowed output
 * token at the output rate, long-context prices once the prompt may cross the threshold.
 */
export function maxCostNanoUsd(
  model: string,
  promptTokens: number,
  maxOutputTokens: number,
  longCache = false,
): number {
  const info = pricedModel(model);
  const prices = forPrompt(info, promptTokens, info.prices);
  return promptTokens * dearestPromptRate(prices, longCache) + maxOutputTokens * prices.output;
}

/** How many output tokens `nanoUsd` still buys once the prompt is paid at its dearest, or 0. */
export function outputTokensWithin(model: string, promptTokens: number, nanoUsd: number, longCache = false): number {
  const info = pricedModel(model);
  const prices = forPrompt(info, promptTokens, info.prices);
  const left = nanoUsd - promptTokens * dearestPromptRate(prices, longCache);
  return left > 0 ? Math.floor(left / prices.output) : 0;
}

export const nanoUsdToUsd = (nano: number) => nano / 1e9;
export const usdToNanoUsd = (usd: number) => Math.round(usd * 1e9);
