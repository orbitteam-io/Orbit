/** One provider of models, and the API it speaks. */
export interface ProviderInfo {
  label: string;
  /** The API it speaks, which picks its adapter (`createModelProviders`). */
  protocol: "anthropic" | "openai" | "gemini" | "openrouter" | "commandcode" | "custom";
  /** Replaces the SDK's default host. */
  baseURL?: string;
  /**
   * Another company's Anthropic-compatible endpoint, sent only what it takes (`createAnthropicProvider`).
   * `toolChoiceAny`: it honors `tool_choice: any` with thinking off, so a structured answer can force its tool.
   */
  compat?: { toolChoiceAny: boolean };
}

/** An Anthropic-compatible API of another company, at its own address. */
const compatible = (label: string, baseURL: string, toolChoiceAny: boolean) =>
  ({ label, protocol: "anthropic", baseURL, compat: { toolChoiceAny } }) as const;

/**
 * The providers Orbit talks to. Adding one takes an entry here, its models with their prices, and an adapter for its
 * protocol; the database keeps the id as text, so no migration is needed.
 */
export const PROVIDERS = {
  anthropic: { label: "Claude", protocol: "anthropic" },
  openai: { label: "OpenAI", protocol: "openai" },
  gemini: { label: "Gemini", protocol: "gemini" },
  deepseek: compatible("DeepSeek", "https://api.deepseek.com/anthropic", true),
  moonshot: compatible("Kimi", "https://api.moonshot.ai/anthropic", true),
  // Z.ai documents only `tool_choice: auto`. MiniMax documents `any` too, not tried here yet, so its tool isn't forced.
  zai: compatible("Z.ai", "https://api.z.ai/api/anthropic", false),
  minimax: compatible("MiniMax", "https://api.minimax.io/anthropic", false),
  // Its models come from its public list at run time (`openrouter.ts`), never from the catalog.
  openrouter: { label: "OpenRouter", protocol: "openrouter" },
  // Claude over Anthropic Messages, every other model over Chat Completions (`commandcode.ts`).
  commandcode: { label: "Command Code", protocol: "commandcode" },
  // A workspace's own endpoint (ADR 0146): its address, API style and models are on its credential (`custom.ts`).
  custom: { label: "Other provider", protocol: "custom" },
} as const satisfies Record<string, ProviderInfo>;

export type ProviderId = keyof typeof PROVIDERS;
export const PROVIDER_IDS = Object.keys(PROVIDERS) as [ProviderId, ...ProviderId[]];

export const isKnownProvider = (id: string): id is ProviderId => Object.hasOwn(PROVIDERS, id);
