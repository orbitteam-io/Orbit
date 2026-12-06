import { createAnthropicProvider } from "./anthropic";
import { createOpenRouterProvider } from "./openrouter";
import { type ModelProvider, type ModelResult, ProviderError } from "./types";

/** Command Code's API (ADR 0174). */
export const COMMANDCODE_API = "https://api.commandcode.ai/provider";

/** Its models' ids in the catalog: `commandcode:<the model's own id>`. */
const ID_PREFIX = "commandcode:";

export const isCommandCodeModel = (id: string) => id.startsWith(ID_PREFIX) && id.length > ID_PREFIX.length;

/** The model's own id inside a `commandcode:` id, or null for any other id. */
export function commandCodeModelOf(id: string): string | null {
  return isCommandCodeModel(id) ? id.slice(ID_PREFIX.length) : null;
}

/**
 * Command Code's models. It serves Claude only over Anthropic Messages and every other model only over Chat
 * Completions, so each call goes to the adapter its model needs. The full `commandcode:` id comes back and a cost the
 * server reports is dropped: the catalog prices the call.
 */
export function createCommandCodeProvider(options: { fetch?: typeof fetch; maxRetries?: number } = {}): ModelProvider {
  const shared = { fetch: options.fetch, maxRetries: options.maxRetries };
  const claude = createAnthropicProvider({
    id: "commandcode",
    baseURL: COMMANDCODE_API,
    compat: { toolChoiceAny: true },
    ...shared,
  });
  const others = createOpenRouterProvider({
    compatible: { id: "commandcode", baseURL: `${COMMANDCODE_API}/v1` },
    ...shared,
  });
  return {
    id: "commandcode",
    async stream(request, streamOptions): Promise<ModelResult> {
      const model = commandCodeModelOf(request.model);
      if (!model) throw new ProviderError(`${request.model} isn't one of Command Code's models`, false);
      const adapter = model.startsWith("claude-") ? claude : others;
      const answer = await adapter.stream({ ...request, model }, streamOptions);
      const { costNanoUsd: _reported, ...result } = answer;
      return { ...result, model: request.model };
    },
  };
}
