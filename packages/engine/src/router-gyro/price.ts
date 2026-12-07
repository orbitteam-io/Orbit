import { usdToNanoUsd } from "@cyryx-orbit/providers";

/** A Gyro call's usage, recorded with kind `router` and provider `typesafe`. */
export interface GyroUsage {
  orgId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** The call's cost, from `gyroCostOf`. */
  costNanoUsd: number;
}

/**
 * Gyro's price: $0.042 a million input tokens ($42 a billion), with output tokens free (docs.typesafe.ai/models,
 * 2026-10). In nano-USD a token, like the catalog (USD a million × 1000), that is 42.
 */
export const GYRO_NANO_USD_PER_INPUT_TOKEN = 42;
export const gyroCostNanoUsd = (inputTokens: number) => Math.round(inputTokens * GYRO_NANO_USD_PER_INPUT_TOKEN);

/**
 * What a Gyro call cost: what OpenRouter charged for it (`usage.cost` in USD, recorded as its models' calls are, ADR
 * 0087 §6), else Gyro's price for its input tokens, since TypeSafe tells no cost.
 */
export function gyroCostOf(usage?: { input_tokens?: number; cost?: unknown }): number {
  const charged = usage?.cost;
  if (typeof charged === "number" && Number.isFinite(charged) && charged >= 0) return usdToNanoUsd(charged);
  return gyroCostNanoUsd(usage?.input_tokens ?? 0);
}
