import { createAnthropicProvider } from "./anthropic";
import { PROVIDERS, type ProviderInfo } from "./catalog";
import { createCommandCodeProvider } from "./commandcode";
import { createCustomProvider } from "./custom";
import { createGeminiProvider } from "./gemini";
import { createOpenAIProvider } from "./openai";
import { createOpenRouterProvider } from "./openrouter";
import type { ModelProvider } from "./types";

export * from "./anthropic";
export * from "./catalog";
export * from "./commandcode";
export * from "./context-limits";
export * from "./custom";
export * from "./embeddings";
export * from "./gemini";
export * from "./images";
export * from "./key-check";
export * from "./openai";
export * from "./openrouter";
export * from "./types";

type DefaultsOptions = {
  /** How calls reach workspaces' own endpoints (on Orbit Cloud, the server's guarded fetch). */
  endpointFetch?: typeof fetch;
  /** This server's version, for an endpoint that wants it in the User-Agent. */
  version?: string;
  /** Ask Claude's and OpenAI's reasoning models for the notes they write between tool calls (`MODEL_PROGRESS_NOTES`). */
  progressNotes?: boolean;
};

/** The adapter for a provider, by the protocol it speaks; Anthropic's Messages API is every other provider's. */
function adapterFor(id: string, info: ProviderInfo, options: DefaultsOptions): ModelProvider {
  switch (info.protocol) {
    case "custom":
      return createCustomProvider({ fetch: options.endpointFetch, version: options.version });
    case "openai":
      return createOpenAIProvider({ progressNotes: options.progressNotes });
    case "gemini":
      return createGeminiProvider();
    case "openrouter":
      return createOpenRouterProvider();
    case "commandcode":
      return createCommandCodeProvider();
    default:
      return createAnthropicProvider({
        id,
        baseURL: info.baseURL,
        compat: info.compat,
        progressNotes: options.progressNotes,
      });
  }
}

/** One adapter for each entry of `PROVIDERS`: the server's defaults, any of which a module may replace. */
export function createModelProviders(options: DefaultsOptions = {}): Record<string, ModelProvider> {
  const providers: Record<string, ModelProvider> = {};
  for (const [id, info] of Object.entries(PROVIDERS) as [string, ProviderInfo][]) {
    providers[id] = adapterFor(id, info, options);
  }
  return providers;
}
