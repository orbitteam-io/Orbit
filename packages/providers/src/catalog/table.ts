import type { ModelInfo, TokenPrices } from "./info";
import type { ProviderId } from "./providers";

/*
 * The fixed catalog: every model with a known price. A cache write costs the input rate unless a row says otherwise
 * (Anthropic's 5-minute write is 1.25 × input; a 1-hour one is `LONG_CACHE_WRITE` × input). Update a row when its maker
 * changes a price: usage records keep the cost of their own time.
 */

/** Prices in nano-USD per token: input, output, cache read, cache write (the input rate unless given). */
const priced = (input: number, output: number, cacheRead: number, cacheWrite = input): TokenPrices => ({
  input,
  output,
  cacheRead,
  cacheWrite,
});

/** Every price scaled, for a discount or a surcharge (cache writes and reads included). */
const scaled = (prices: TokenPrices, by: { input: number; output: number }): TokenPrices => ({
  input: prices.input * by.input,
  output: prices.output * by.output,
  cacheRead: prices.cacheRead * by.input,
  cacheWrite: prices.cacheWrite * by.input,
});

const HALF = { input: 0.5, output: 0.5 };

// Claude 5.x on its own API: every effort, up to 128K output tokens (platform.claude.com, 2026-11-21).
const CLAUDE_EFFORTS = ["max", "xhigh", "high", "medium", "low"] as const;

/** Haiku's prices past 100K prompt tokens, on Anthropic's API and through Command Code. */
const HAIKU_LONG = { aboveInputTokens: 100_000, prices: priced(500, 2500, 50, 625) };

/** A Claude model on Anthropic's API, 1M window. `light`: no server-side fallback and no progress updates (Haiku). */
function claude(label: string, prices: TokenPrices, extra: Partial<ModelInfo> = {}, light = false): ModelInfo {
  const { longContext, ...rest } = extra;
  return {
    provider: "anthropic",
    label,
    prices,
    ...(longContext ? { longContext } : {}),
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    efforts: CLAUDE_EFFORTS,
    serverSideFallback: !light,
    ...(light ? {} : { thinkingUpdates: true as const }),
    ...rest,
  };
}

/** OpenAI's long prompts (past 272K): input, cached input and cache writes at 2×, output at 1.5×. */
const openaiLong = (prices: TokenPrices) => ({
  aboveInputTokens: 272_000,
  prices: scaled(prices, { input: 2, output: 1.5 }),
});

/** An OpenAI reasoning model, 1.05M window. */
const gpt = (label: string, prices: TokenPrices, extra: Partial<ModelInfo> = {}): ModelInfo => ({
  provider: "openai",
  label,
  prices,
  longContext: openaiLong(prices),
  contextWindow: 1_050_000,
  serverSideFallback: false,
  reasoning: true,
  ...extra,
});

/** A Gemini model, 1M window (1,048,576); `introUntil`: half price until that day. */
function gemini(label: string, prices: TokenPrices, extra: Partial<ModelInfo> = {}, introUntil?: string): ModelInfo {
  return {
    provider: "gemini",
    label,
    prices,
    ...(introUntil ? { intro: { until: introUntil, prices: scaled(prices, HALF) } } : {}),
    contextWindow: 1_048_576,
    serverSideFallback: false,
    ...extra,
  };
}

/** A model of an Anthropic-compatible provider. */
function compatible(
  provider: ProviderId,
  label: string,
  prices: TokenPrices,
  contextWindow: number,
  extra: Partial<ModelInfo> = {},
): ModelInfo {
  const { longContext, ...rest } = extra;
  return {
    provider,
    label,
    prices,
    ...(longContext ? { longContext } : {}),
    contextWindow,
    serverSideFallback: false,
    ...rest,
  };
}

// DeepSeek's peak hours through Command Code, at full price: the other 17 hours of a weekday and all weekend cost half.
const DEEPSEEK_PEAK = [
  [1, 4],
  [6, 10],
] as const;

/** A model through Command Code: offered only with its key. `offPeak`: DeepSeek's half price outside its peak hours. */
function viaCommandCode(
  label: string,
  prices: TokenPrices,
  contextWindow: number,
  extra: Partial<ModelInfo> & { offPeakHalf?: true } = {},
): ModelInfo {
  const { offPeakHalf, longContext, ...rest } = extra;
  return {
    provider: "commandcode",
    pick: false,
    label,
    prices,
    ...(offPeakHalf ? { offPeak: { prices: scaled(prices, HALF), peakHoursUtc: DEEPSEEK_PEAK } } : {}),
    ...(longContext ? { longContext } : {}),
    contextWindow,
    serverSideFallback: false,
    ...rest,
  };
}

const ONE_M = 1_000_000;
const ONE_MI = 1_048_576;

export const MODEL_CATALOG: Record<string, ModelInfo> = {
  // Anthropic's list prices (pricing page 2026-10-20, Fable 5.1 2026-11-09). Fable 5.2 succeeds 5.1 for less across its
  // whole 1M window (2026-11-17). Neither Fable has a tier or a pick for routing or system tasks: people choose them.
  "claude-fable-5-2": claude("Claude Fable 5.2", priced(8000, 40000, 200, 10000)),
  "claude-fable-5-1": claude("Claude Fable 5.1", priced(10000, 50000, 250, 12500)),
  "claude-opus-5-5": claude("Claude Opus 5.5", priced(4000, 20000, 200, 5000), { tier: "large" }),
  "claude-sonnet-5-5": claude("Claude Sonnet 5.5", priced(2000, 10000, 100, 2500), {
    recommended: true,
    tier: "medium",
  }),
  "claude-haiku-5-5": claude(
    "Claude Haiku 5.5",
    priced(100, 500, 10, 125),
    { longContext: HAIKU_LONG, cheap: true, router: true, leastThinking: "off", tier: "small" },
    true,
  ),
  // OpenAI's Standard tier (developers.openai.com/api/docs/pricing, 2026-10-20; Terra 2026-10-31; GPT-6 Astra
  // 2026-11-09; GPT-6.2 2026-11-17), cache writes at the 30-minute rate. The Astras (flagships, 4 to 5 times Sol's
  // prices) and Terra have no tier and no pick: people choose them. GPT-6.2 Sol is the everyday model (and Codex's
  // default); it refuses effort `none`, which goes as `low`.
  "gpt-6.2-astra": gpt("GPT-6.2 Astra", priced(8000, 40000, 400, 10000)),
  "gpt-6.2-sol": gpt("GPT-6.2 Sol", priced(2000, 10000, 100, 2500), { recommended: true, tier: "medium" }),
  "gpt-6-astra": gpt("GPT-6 Astra", priced(10000, 50000, 1000, 12500)),
  "gpt-6.1-sol": gpt("GPT-6.1 Sol", priced(2000, 10000, 100, 2500)),
  "gpt-6.1-terra": gpt("GPT-6.1 Terra", priced(1000, 5000, 50, 1250)),
  "gpt-6-sol": gpt("GPT-6 Sol", priced(2000, 10000, 200, 2500)),
  "gpt-6-luna": gpt("GPT-6 Luna", priced(100, 500, 10, 125), {
    cheap: true,
    router: true,
    leastThinking: "off",
    tier: "small",
  }),
  // Gemini over the Interactions API, Standard tier (ai.google.dev/gemini-api/docs/pricing 2026-10-27; Carbon and
  // Hydrogen 2026-11-17; Neon 2026-11-20 at aistudio.google.com/docs/pricing). Thinking bills as output; caching is
  // implicit with no write charge. Carbon (strongest reasoning) and Neon (fast reasoning) have no tier: people choose
  // them. Hydrogen succeeds 3.8 Flash as the everyday model. Flash-Lite can't stop thinking: `minimal` is its least.
  "gemini-4-carbon": gemini("Gemini 4 Carbon", priced(4000, 20000, 200), {}, "2026-12-01"),
  "gemini-4-neon": gemini("Gemini 4 Neon", priced(3000, 15000, 150)),
  "gemini-4-argon": gemini("Gemini 4 Argon", priced(4000, 20000, 200), { tier: "large" }, "2026-12-01"),
  "gemini-4-hydrogen": gemini("Gemini 4 Hydrogen", priced(1500, 7500, 75), { recommended: true, tier: "medium" }),
  "gemini-3.8-flash": gemini("Gemini 3.8 Flash", priced(1500, 7500, 150), {}, "2027-01-01"),
  "gemini-3.5-flash-lite": gemini("Gemini 3.5 Flash-Lite", priced(300, 2500, 30), {
    cheap: true,
    router: true,
    leastThinking: "minimal",
    tier: "small",
  }),
  // Anthropic-compatible providers, from each one's pricing page (2026-10-24). DeepSeek's rows keep its peak rates
  // (off-peak is half), so budgets err high; `deepseek-flash` is served by DeepSeek-V4.1-Flash-1017. Its Anthropic
  // guide (api-docs.deepseek.com/guides/anthropic_api, 2026-11-25) says flash reads base64 pictures in tool results,
  // and a document only by `file` or `text` source, so a PDF stays out; v4-pro swaps a picture for a placeholder.
  "deepseek-flash": compatible("deepseek", "DeepSeek Flash", priced(300, 1200, 6), ONE_M, {
    cheap: true,
    router: true,
    leastThinking: "off",
    recommended: true,
    tier: "small",
    images: true,
  }),
  "deepseek-v4-pro": compatible("deepseek", "DeepSeek V4 Pro", priced(1320, 3960, 44), ONE_M, { tier: "large" }),
  // K3.1 Pro is Kimi's strongest and cheapest; K3, the previous flagship, stays choosable but "Automático" skips it.
  "kimi-k3.1-pro": compatible("moonshot", "Kimi K3.1 Pro", priced(2000, 10000, 200), ONE_MI, {
    recommended: true,
    tier: "medium",
  }),
  "kimi-k3": compatible("moonshot", "Kimi K3", priced(3000, 15000, 300), ONE_MI),
  "glm-5.3": compatible("zai", "GLM-5.3", priced(1400, 4400, 260), ONE_M, { recommended: true, tier: "medium" }),
  // Always thinks (Z.ai: it "cannot be disabled"), yet still the line's fastest for routing.
  "glm-5.3-flash": compatible("zai", "GLM-5.3 Flash", priced(150, 500, 30), ONE_M, {
    cheap: true,
    router: true,
    tier: "small",
  }),
  // M3 routes for MiniMax with thinking off by default; M3.1 Flash always thinks (at `max` unless told) for the same
  // cost a call.
  "MiniMax-M3": compatible("minimax", "MiniMax M3", priced(300, 1200, 60), ONE_M, {
    longContext: { aboveInputTokens: 512_000, prices: priced(600, 2400, 120) },
    router: true,
    leastThinking: "off",
    recommended: true,
    tier: "medium",
  }),
  "MiniMax-M3.1-Flash": compatible("minimax", "MiniMax M3.1 Flash", priced(150, 600, 15), ONE_M, {
    cheap: true,
    tier: "small",
  }),
  // Command Code at its published rates (commandcode.ai/docs/resources/pricing-limits), since its model list has no
  // prices. Claude's and GPT's rows keep their makers' long-context prices.
  "commandcode:claude-opus-5-5": viaCommandCode("Claude Opus 5.5", priced(4000, 20000, 200, 5000), ONE_M),
  "commandcode:claude-sonnet-5-5": viaCommandCode("Claude Sonnet 5.5", priced(2000, 10000, 100, 2500), ONE_M, {
    tier: "large",
  }),
  "commandcode:claude-haiku-5-5": viaCommandCode("Claude Haiku 5.5", priced(100, 500, 10, 125), ONE_M, {
    longContext: HAIKU_LONG,
    router: true,
    leastThinking: "off",
  }),
  "commandcode:gpt-6.1-sol": viaCommandCode("GPT-6.1 Sol", priced(2000, 10000, 100, 2500), 1_050_000, {
    longContext: openaiLong(priced(2000, 10000, 100, 2500)),
  }),
  "commandcode:gpt-6-luna": viaCommandCode("GPT-6 Luna", priced(100, 500, 10, 125), 1_050_000, {
    longContext: openaiLong(priced(100, 500, 10, 125)),
  }),
  "commandcode:zai-org/GLM-5.3": viaCommandCode("GLM-5.3", priced(1400, 4400, 260), ONE_M, {
    recommended: true,
    tier: "medium",
  }),
  "commandcode:moonshotai/Kimi-K3.1-Pro": viaCommandCode("Kimi K3.1 Pro", priced(2000, 10000, 200), ONE_MI),
  "commandcode:deepseek/deepseek-v4-pro": viaCommandCode("DeepSeek V4 Pro", priced(1320, 3960, 44), ONE_M, {
    offPeakHalf: true,
  }),
  "commandcode:deepseek/deepseek-v4.1-flash": viaCommandCode("DeepSeek V4.1 Flash", priced(300, 1200, 6), ONE_M, {
    offPeakHalf: true,
    cheap: true,
    tier: "small",
  }),
  "commandcode:google/gemini-3.8-flash": viaCommandCode("Gemini 3.8 Flash", priced(1500, 7500, 150), ONE_M),
  "commandcode:deepseek/deepseek-v4.1-flash-fast": viaCommandCode(
    "DeepSeek V4.1 Flash Fast",
    priced(320, 1160, 32),
    ONE_M,
    { offPeakHalf: true },
  ),
  "commandcode:deepseek/deepseek-v4.1-flash-ultrafast": viaCommandCode(
    "DeepSeek V4.1 Flash Ultrafast",
    priced(2400, 9600, 48),
    ONE_MI,
  ),
  "commandcode:z-ai/glm-5.3-flash": viaCommandCode("GLM-5.3 Flash", priced(150, 500, 30), ONE_MI),
  "commandcode:z-ai/glm-5.3-flashx": viaCommandCode("GLM-5.3 FlashX", priced(370, 1250, 75), ONE_M, {
    structuredOutput: false,
  }),
  "commandcode:moonshotai/Kimi-K2.7-Code": viaCommandCode("Kimi K2.7 Code", priced(950, 4000, 190), 256_000),
  "commandcode:moonshotai/Kimi-K2.7-Code-Highspeed": viaCommandCode(
    "Kimi K2.7 Code HighSpeed",
    priced(1900, 8000, 380),
    262_000,
  ),
  "commandcode:minimax/minimax-m3.1-flash": viaCommandCode("MiniMax M3.1 Flash", priced(150, 600, 15), ONE_M, {
    structuredOutput: false,
  }),
  "commandcode:xiaomi/mimo-v2.6-pro": viaCommandCode("MiMo V2.6 Pro", priced(435, 870, 4), ONE_MI, {
    structuredOutput: false,
  }),
  "commandcode:xiaomi/mimo-v2.6-pro-ultraspeed": viaCommandCode(
    "MiMo V2.6 Pro UltraSpeed",
    priced(4350, 8700, 36),
    ONE_MI,
    { structuredOutput: false },
  ),
  "commandcode:xiaomi/mimo-v2.6-flash": viaCommandCode("MiMo V2.6 Flash", priced(140, 280, 3), ONE_MI, {
    structuredOutput: false,
  }),
  "commandcode:meta/muse-spark-1.3": viaCommandCode("Muse Spark 1.3", priced(1250, 4250, 150), ONE_MI),
  "commandcode:meta/muse-spark-1.3-contributor": viaCommandCode(
    "Muse Spark 1.3 Contributor",
    priced(100, 200, 2),
    ONE_MI,
  ),
  "commandcode:meta/muse-spark-open": viaCommandCode("Muse Spark Open", priced(1250, 4250, 150), ONE_MI),
  "commandcode:meta/muse-ember": viaCommandCode("Muse Ember", priced(100, 500, 4), ONE_MI),
};
