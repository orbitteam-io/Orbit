import type { ModelRequest } from "../types";
import type { ProviderId } from "./providers";

/**
 * Prices in nano-USD per token (1e-9 USD), that is USD per million tokens × 1000, so every cost is a whole number.
 * Usage records keep the cost computed at their time, so a price change never reprices history.
 */
export interface TokenPrices {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** The sizes "Automático" chooses from: a fast cheap model, the everyday one, the strongest. */
export type ModelTier = "small" | "medium" | "large";
export const MODEL_TIERS: readonly ModelTier[] = ["small", "medium", "large"];

export interface ModelInfo {
  provider: ProviderId;
  label: string;
  prices: TokenPrices;
  /** Lower prices the provider charges until a day (UTC, exclusive); `prices` apply from then on. */
  intro?: { until: string; prices: TokenPrices };
  /** Lower prices outside peak hours (UTC `[from, to)`, Monday to Friday; weekends are off-peak); `prices` are peak. */
  offPeak?: { prices: TokenPrices; peakHoursUtc: readonly (readonly [number, number])[] };
  /** The prices of the whole request once its prompt passes `aboveInputTokens`. */
  longContext?: { aboveInputTokens: number; prices: TokenPrices };
  /** Ask the API to retry a refused request on a fallback model (Anthropic's `fallbacks: "default"`). */
  serverSideFallback: boolean;
  /** It takes a reasoning `effort` (OpenAI's reasoning models). */
  reasoning?: boolean;
  /** The provider's small, cheap model (summaries, reflection). */
  cheap?: boolean;
  /**
   * The provider's pick for routing and the judge (`routerModelOf`): its fastest model with the least thinking, at
   * about US$ 0.0006 a call or less. Not always the `cheap` one: one that always thinks is slower for the same cost.
   */
  router?: boolean;
  /** The least thinking it allows, which `effort: "none"` asks for: `off`, or `minimal`. Absent: `none` goes as `low`. */
  leastThinking?: "off" | "minimal";
  /**
   * It returns the notes it writes between tool calls as progress-update thinking blocks, empty unless asked with
   * `thinking.display: "updates"` (Anthropic beta `thinking-display-updates-2026-08-18`).
   */
  thinkingUpdates?: true;
  /** Suggested for new agents of its provider. */
  recommended?: boolean;
  /** Its size in the provider's line, for "Automático": each run picks a tier, mapped back to a model. */
  tier?: ModelTier;
  /** Context window in tokens, prompt and output together; absent: `DEFAULT_CONTEXT_WINDOW`. */
  contextWindow?: number;
  /** The most output tokens one call may ask for; the gateway caps each call there. */
  maxOutputTokens?: number;
  /** The efforts it takes, strongest first, a request's going as the nearest. Absent: any up to `high` (`effortWithin`). */
  efforts?: readonly string[];
  /** It can't follow an `outputSchema`, so it is never picked for routing, the judge or summaries. */
  structuredOutput?: false;
  /** It reads tool results' pictures (no PDFs) through its provider's Anthropic-compatible endpoint. */
  images?: true;
  /**
   * `false`: the pickers offer it only to a workspace with its provider's key (OpenRouter's long list, Command
   * Code's). `true`: a long list's good pick, shown first, greyed without a key. Absent: a catalog model.
   */
  pick?: boolean;
  /** No prices known (a workspace's own endpoint, ADR 0146): its calls cost nothing and only count tokens. */
  unpriced?: true;
  /** A workspace endpoint's name (ADR 0146), which the pickers group its models under. */
  endpoint?: string;
}

/** An agent's model setting that is no model: each run picks its tier and effort (`auto-model.ts`). Never sent out. */
export const AUTO_MODEL = "auto";
export const isAutoModel = (model: string | null | undefined) => model === AUTO_MODEL;

type Effort = NonNullable<ModelRequest["effort"]>;

/** The effort a model is sent: `xhigh` and `max` go as `high` unless its row lists them (`efforts`). */
export function effortWithin<E extends Effort>(effort: E | undefined): Exclude<E, "xhigh" | "max"> | "high" | undefined;
export function effortWithin<E extends Effort>(
  effort: E | undefined,
  info: ModelInfo | undefined,
): E | "high" | undefined;
export function effortWithin(effort: Effort | undefined, info?: ModelInfo): Effort | undefined {
  const strongest = effort === "xhigh" || effort === "max";
  if (strongest && !info?.efforts?.includes(effort)) return "high";
  return effort;
}

/** The window assumed for a model the catalog doesn't size: the smallest current one, so runs stay inside it. */
export const DEFAULT_CONTEXT_WINDOW = 200_000;
