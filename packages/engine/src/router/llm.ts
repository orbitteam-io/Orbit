import { modelInfo, modelProvider } from "@cyryx-orbit/providers";
import type { ModelGateway } from "../gateway";
import { parseRouterOutput, scoresOf } from "./answer";
import { routerPrompt } from "./prompt";
import { RouterSkip, type RouterStrategy } from "./types";

/** A small model answers within this, or the next step decides. */
export const ROUTER_MODEL_TIMEOUT_MS = 8000;

/**
 * The chain's small-model step: one structured call through the Model Gateway (usage kind `router`) with the
 * organization's small model, thinking off where the model allows. It only uses `ModelRequest.outputSchema`, so any
 * provider works. With no small model it is skipped.
 */
export function createLlmRouterStrategy(deps: {
  gateway: ModelGateway;
  /** The organization's small model (`smallModelFor`); null means none, and the step is skipped. */
  resolveModel(orgId: string): Promise<string | null>;
}): RouterStrategy {
  return {
    name: "llm",
    async decide(input) {
      const model = await deps.resolveModel(input.orgId);
      if (!model) throw new RouterSkip();
      const { system, prompt, schema } = routerPrompt(input);
      const signal = AbortSignal.timeout(ROUTER_MODEL_TIMEOUT_MS);
      // Thinking counts toward the cap: a model that can't turn it off needs room for it.
      const maxTokens = modelInfo(model)?.leastThinking === "off" ? 512 : 2048;
      const request = {
        orgId: input.orgId,
        kind: "router" as const,
        model,
        system,
        messages: [{ role: "user" as const, content: prompt }],
        maxTokens,
        effort: "none" as const,
        outputSchema: schema,
        signal,
      };
      const result = await deps.gateway.complete(request).catch((error: unknown) => {
        throw signal.aborted ? new Error(`no answer in ${ROUTER_MODEL_TIMEOUT_MS / 1000} s`) : error;
      });
      const parsed = parseRouterOutput(result.text);
      return {
        ...scoresOf(input, parsed),
        reason: parsed.reason.slice(0, 500),
        usageRecordId: result.usageRecordId,
        strategy: `llm:${model}`,
        decidedBy: { step: "model", model, provider: modelProvider(model) ?? "" },
      };
    },
  };
}
