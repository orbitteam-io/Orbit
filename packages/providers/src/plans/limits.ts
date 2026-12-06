import { planModel } from "./choice";
import type { PlanModel } from "./coding";
import { planOf } from "./listed";

/* Limits a plan keeps per model (`limitsPerModel`), and what "Automático" runs while one is reached. */

/**
 * On a plan whose models each have their own limits, the model a stored value runs (`planModel`), which its limit is
 * kept under; null on any other plan or with no value.
 */
export function ownLimitsModel(provider: unknown, value: string | null | undefined): PlanModel | null {
  const plan = planOf(provider);
  if (!plan?.limitsPerModel || !value) return null;
  return planModel(plan, value);
}

/** How long a model's own limit holds once seen when it gave no reset time (or no subscription): then a turn asks. */
export const MODEL_LIMIT_HOLD_MS = 30 * 60_000;

type SeenLimit = { at: string; until?: string; region?: true; off?: true; inactive?: true };

/**
 * A model's own limit, from what the server keeps (`PlanUsage.models`), while it still holds: until its reset, else for
 * `MODEL_LIMIT_HOLD_MS` from when it was seen. `region`: it needs the account's Global region. `off`: the plan refused
 * it for this key. Those two hold until something changes (a new key, someone choosing the model again, a turn on it
 * going through), since asking again brings the same refusal. `inactive`: the key's workspace has no subscription,
 * which every model of the plan answers alike.
 */
export function modelLimitOf(
  models: Readonly<Record<string, SeenLimit>> | undefined,
  id: string | null | undefined,
  now = Date.now(),
): { until: number | null; region: boolean; off: boolean; inactive: boolean } | null {
  const seen = id ? models?.[id] : undefined;
  if (!seen) return null;
  if (seen.until) {
    const reset = Date.parse(seen.until);
    return reset > now ? { until: reset, region: false, off: false, inactive: false } : null;
  }
  const region = seen.region === true;
  const off = seen.off === true;
  const stillHeld = region || off || now - Date.parse(seen.at) < MODEL_LIMIT_HOLD_MS;
  return stillHeld ? { until: null, region, off, inactive: seen.inactive === true } : null;
}

/**
 * How Claude Code reports a 403 from a plan's endpoint ("API Error: 403 {…}"): on a key it is the plan refusing the
 * model (turned off in its workspace, or the whole account), never the key itself, which gets a 401.
 */
export const PLAN_FORBIDDEN_TEXT = /\bAPI Error:? 403\b/i;

/**
 * OpenCode Go's 403 for a key whose workspace has no active Go subscription: `Account.Disabled`, "An active OpenCode Go
 * subscription is required to use Go models." (as quoted in public reports, 2026-09). It refuses every model alike, so
 * no setting of one model helps.
 */
export const PLAN_INACTIVE_TEXT = /Account\.Disabled|active (?:OpenCode )?Go subscription/i;

/**
 * What "Automático" runs for `value` (an alias, or `auto`) on a plan with per-model limits: the model it maps to unless
 * that one is held now; then the model that last answered with this key (`answered`) if it isn't held; else the plan's
 * first `cheap` or `smart` model that needs nothing of the account, isn't free and isn't held. Otherwise `value`.
 */
export function autoPlanModel(
  provider: unknown,
  value: string | undefined,
  usage: { models?: Parameters<typeof modelLimitOf>[0]; answered?: string } | null | undefined,
  now = Date.now(),
): string | undefined {
  const mapped = ownLimitsModel(provider, value);
  if (!mapped) return value;
  const held = modelLimitOf(usage?.models, mapped.id, now);
  // With no subscription every model is refused the same way: switching would only be refused again.
  if (!held || held.inactive) return value;
  const open = (id: string) => id !== mapped.id && modelLimitOf(usage?.models, id, now) === null;
  const models = planOf(provider)?.claudeCode.models ?? [];
  const answered = usage?.answered;
  if (answered && open(answered) && models.some((m) => m.id === answered)) return answered;
  const fallback = models.find((m) => (m.tag === "cheap" || m.tag === "smart") && !m.needs && !m.free && open(m.id));
  return fallback?.id ?? value;
}
