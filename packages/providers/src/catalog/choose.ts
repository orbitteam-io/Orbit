import type { ModelRequest } from "../types";
import { effortWithin, MODEL_TIERS, type ModelInfo, type ModelTier } from "./info";
import { contextWindowOf, listedModels, modelInfo } from "./registry";

/*
 * Picking among a provider's models: the one for system tasks, for routing, for a tier of "Automático", and how much
 * an agent's call may write.
 */

const modelsOf = (provider: string) => listedModels().filter(([, info]) => info.provider === provider);
const firstWhere = (models: [string, ModelInfo][], wanted: (info: ModelInfo) => unknown) =>
  models.find(([, info]) => wanted(info))?.[0];

/** What a provider's system tasks run on (summaries, reflection): its cheap model, else its suggested one. */
export function cheapModelOf(provider: string): string | null {
  const own = modelsOf(provider);
  return firstWhere(own, (m) => m.cheap) ?? firstWhere(own, (m) => m.recommended) ?? null;
}

/** A provider's model for routing and the judge, never a large one; null for a line without one. */
export function routerModelOf(provider: string): string | null {
  return firstWhere(modelsOf(provider), (m) => m.router) ?? null;
}

/**
 * The item for a tier: that tier, else the closest smaller one going down, else the closest larger one going up (a
 * line with no large model answers with its medium one). The apps label Automático's defaults the same way.
 */
export function nearestTier<T>(
  models: readonly T[],
  tier: ModelTier,
  tierOf: (model: T) => ModelTier | undefined,
): T | undefined {
  const at = MODEL_TIERS.indexOf(tier);
  const downward = MODEL_TIERS.slice(0, at + 1).reverse();
  const upward = MODEL_TIERS.slice(at + 1);
  for (const wanted of downward.concat(upward)) {
    for (const model of models) if (tierOf(model) === wanted) return model;
  }
  return undefined;
}

/** A provider's model for a tier (`nearestTier`); null when none of its models has one. */
export function modelForTier(provider: string, tier: ModelTier): string | null {
  return nearestTier(modelsOf(provider), tier, ([, info]) => info.tier)?.[0] ?? null;
}

/**
 * How much an agent's call may write when the server sets no cap (`AGENT_MAX_OUTPUT_TOKENS`). Thinking counts against
 * it and 16K cut long answers and large tool inputs, so 64K, 128K at `max`, never past what the model's row allows.
 * A model no row sizes is asked the same: the gateway learns its limit from its list or its refusal and retries. At
 * most a quarter of the window, 16K at the least, since the cap is held back from what the prompt may use.
 */
export function agentOutputTokens(model: string, effort?: ModelRequest["effort"]): number {
  const info = modelInfo(model);
  const wanted = effortWithin(effort, info) === "max" ? 128_000 : 64_000;
  const quarter = Math.max(16_000, Math.floor(contextWindowOf(model) / 4));
  return Math.min(wanted, info?.maxOutputTokens ?? wanted, quarter);
}
