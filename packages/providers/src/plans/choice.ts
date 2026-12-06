import {
  CODING_PLANS,
  type CodingPlan,
  isPlanId,
  PLAN_ALIASES,
  PLAN_IDS,
  type PlanAlias,
  type PlanModel,
} from "./coding";
import { learnedPlan, planOf } from "./listed";

/* Which of a plan's models a stored value runs, and what Claude Code is told. */

const isAlias = (v: unknown): v is PlanAlias => PLAN_ALIASES.includes(v as PlanAlias);

/** Claude's own names: `fable`, the alias no plan maps, and every `claude-` id. A plan runs `sonnet` for them. */
const isClaudeName = (v: string) => v === "fable" || v.startsWith("claude-");

/**
 * The model a stored value runs on a plan: its model by id, else the one an alias names, else (`auto`, an alias the
 * plan leaves out, another plan's model, nothing) the one `sonnet` runs.
 */
export function planModel(plan: CodingPlan, value: string | null | undefined): PlanModel {
  const { models } = plan.claudeCode;
  const withAlias = (alias: unknown) => models.find((m) => m.alias === alias);
  return (
    models.find((m) => m.id === value) ??
    (isAlias(value) ? withAlias(value) : undefined) ??
    withAlias("sonnet") ??
    (models[0] as PlanModel)
  );
}

/** How a plan's model is stored and chosen: its alias where it has one (so it carries over to Claude), else its id. */
export const planModelValue = (m: PlanModel): string => m.alias ?? m.id;

/** A coding plan's model by id, whichever plan has it. */
export function planModelById(id: string): PlanModel | undefined {
  for (const plan of PLAN_IDS) {
    const hit = planOf(plan)?.claudeCode.models.find((m) => m.id === id);
    if (hit) return hit;
  }
  return undefined;
}

/** Any coding plan's model id: what an agent on Claude Code may store besides Claude's own. */
export const isPlanModelId = (v: string) => planModelById(v) !== undefined;

/**
 * Claude Code's `--model` for a stored value: an alias as it is (a plan says what it runs); on a plan, one of its
 * models by id; with no plan, `fable` or a Claude id. Anything else runs `sonnet`.
 */
export function claudeCodeModel(plan: CodingPlan | undefined, value: unknown): string {
  if (isAlias(value)) return value;
  if (typeof value !== "string") return "sonnet";
  const runs = plan ? plan.claudeCode.models.some((m) => m.id === value) : isClaudeName(value);
  return runs ? value : "sonnet";
}

/**
 * A plan's model a stored value names that the plan's live list no longer has, so its turns run `sonnet`
 * (`claudeCodeModel`). Null for an alias, a Claude name, another plan's model, a plan with no list, or before this
 * process read the list (the table alone would take any newer model for gone). Labeled by the table where it can.
 */
export function droppedPlanModel(provider: unknown, value: unknown): PlanModel | null {
  if (!isPlanId(provider)) return null;
  const live = learnedPlan(provider);
  if (!live?.modelsUrl) return null;
  if (typeof value !== "string" || isAlias(value) || isClaudeName(value)) return null;
  if (live.claudeCode.models.some((m) => m.id === value) || planModelById(value)) return null;
  const table: readonly PlanModel[] = CODING_PLANS[provider].claudeCode.models;
  return table.find((m) => m.id === value) ?? { id: value, label: value };
}
