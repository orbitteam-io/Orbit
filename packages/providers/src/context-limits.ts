/*
 * How much context an agent reads (`agents.context_tokens`). Pure data for the engine and the apps, so this file
 * imports nothing. With no limit chosen an agent reads its model's whole window; a limit past that window is the
 * window itself, because the smaller of the two wins at run time, so a change of model never needs a new limit.
 */

/** The limits people can choose from, in tokens. */
export const CONTEXT_LIMITS = [200_000, 400_000, 1_000_000] as const;
export type ContextLimit = (typeof CONTEXT_LIMITS)[number];

export function isContextLimit(value: unknown): value is ContextLimit {
  return (CONTEXT_LIMITS as readonly unknown[]).includes(value);
}

/** Programs that summarise early on "Automático": each step of a long run reads the whole context again. */
const SUMMARISE_EARLY = new Set(["claude_code", "codex"]);

/** The limit "Automático" means for a program: 200K for Claude Code and Codex, none for the others. */
export function autoContextFor(kind: string | null | undefined): ContextLimit | null {
  return kind && SUMMARISE_EARLY.has(kind) ? 200_000 : null;
}

/** The limits worth offering under a window: any at or past it would read the same as no limit. */
export function contextLimitsFor(windowTokens: number): ContextLimit[] {
  return CONTEXT_LIMITS.filter((limit) => limit <= windowTokens);
}

/** The window a run reads: the agent's limit when it is set and smaller, else the model's. */
export function contextWindowWithin(windowTokens: number, limit: number | null | undefined): number {
  if (!limit || limit <= 0) return windowTokens;
  return Math.min(windowTokens, limit);
}
