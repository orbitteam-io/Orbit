/*
 * Fallback model lists for the CLIs that list their own models on the agent's computer. What a CLI lists there comes
 * first; these copies by hand only fill in where the runner reported nothing.
 */

type Listed = { id: string; label: string };

/** Rows from `id: label` pairs. */
const rows = (pairs: readonly (readonly [string, string])[]): readonly Listed[] =>
  pairs.map(([id, label]) => ({ id, label }));

/**
 * OpenCode's free tier (ADR 0132): models OpenCode serves at no cost, to its own CLI only ("Free-tier chat models
 * require OpenCode", opencode.ai/docs/zen, 2026-11-02; free list read again 2026-11-09). The CLI runs them with no key.
 */
export const OPENCODE_FREE_MODELS = rows([
  ["opencode/big-pickle", "Big Pickle"],
  ["opencode/beam-free", "Beam Free"],
  ["opencode/crouton-alpha-free", "Crouton Alpha Free"],
  ["opencode/deepseek-v4.1-flash-free", "DeepSeek V4.1 Flash Free"],
  ["opencode/flint-40b-free", "Flint 40B Free"],
  ["opencode/glm-5.3-flash-free", "GLM-5.3 Flash Free"],
  ["opencode/iceman-free", "Iceman Free"],
  ["opencode/inkling-2-small-free", "Inkling 2 Small Free"],
  ["opencode/jev-1.13-free", "Gyro 1.13 Free"],
  ["opencode/longcat-2.5-free", "LongCat 2.5 Free"],
  ["opencode/mimo-v2.6-flash-free", "MiMo V2.6 Flash Free"],
  ["opencode/nemotron-3-ultra-free", "Nemotron 3 Ultra Free"],
  ["opencode/nemotron-3.5-lightning-free", "Nemotron 3.5 Lightning Free"],
  ["opencode/nemotron-3.5-super-vl-free", "Nemotron 3.5 Super VL Free"],
]);

/** A model of OpenCode's free tier by its `provider/model` id: one OpenCode serves (`opencode/`) ending `-free`, or listed. */
export function isOpencodeFreeModel(id: string): boolean {
  if (/^opencode\/[\w.-]+-free$/.test(id)) return true;
  return OPENCODE_FREE_MODELS.some((m) => m.id === id);
}

/**
 * Grok Build's models (ADR 0142) for when the computer listed none (`grok models` asks xAI, so nothing offline); with
 * none chosen the CLI's default runs. grok-4.5 and 4.6 as Grok Build 1.0.34 listed them, grok-4.7 as OpenCode Go lists
 * it (2026-11-04).
 */
export const GROK_BUILD_MODELS = rows([
  ["grok-4.7", "Grok 4.7"],
  ["grok-4.6", "Grok 4.6"],
  ["grok-4.5", "Grok 4.5"],
]);

/** The thinking levels an Antigravity slug may end with, `xhigh` being its "Extra" one. */
const LEVEL_NAMES = { low: "Low", medium: "Medium", high: "High", xhigh: "XHigh" } as const;
type Level = keyof typeof LEVEL_NAMES;

/** One Antigravity model at each of the given levels, in that order: `gemini-4-neon-high`, "Gemini 4 Neon (High)". */
const atLevels = (slug: string, name: string, levels: readonly Level[]) =>
  levels.map((level) => ({ id: `${slug}-${level}`, label: `${name} (${LEVEL_NAMES[level]})` }));

/**
 * The Antigravity CLI's models (ADR 0143) for when the computer listed none (`agy models` asks Google: nothing offline
 * or before an account signs in), a slug per model and thinking level, as antigravity.google/docs/models gave them
 * (2026-11-20): Gemini 4 Neon (the CLI's default) and Argon on paid Google AI Pro, Ultra and Enterprise, Hydrogen on Pro
 * (not its trial), Ultra and Enterprise, 3.8 Flash on every plan. Carbon (Ultra and Enterprise) and the older models
 * (Enterprise only) are left to the CLI's own listing. With none chosen the CLI's default runs.
 */
export const ANTIGRAVITY_MODELS: readonly Listed[] = [
  ...atLevels("gemini-4-neon", "Gemini 4 Neon", ["high", "xhigh", "medium", "low"]),
  ...atLevels("gemini-4-hydrogen", "Gemini 4 Hydrogen", ["high", "xhigh", "medium", "low"]),
  ...atLevels("gemini-4-argon", "Gemini 4 Argon", ["high", "medium", "low"]),
  ...atLevels("gemini-3.8-flash", "Gemini 3.8 Flash", ["high", "medium", "low"]),
];

/**
 * The CLI's own catalog decides what it lists and runs: 1.5.0 has Gemini 4 Argon and 3.8 Flash only; Neon and Hydrogen
 * came with 1.5.12 (on a Gemini API key) and 1.5.13 (Google AI Pro and Ultra, with the app's 2.34.0; changelog read
 * 2026-11-21). An older CLI never lists them, whatever the account's plan.
 */
export const ANTIGRAVITY_NEON_CLI = "1.5.13";

/** The fallback list's models that a CLI older than `ANTIGRAVITY_NEON_CLI` doesn't know. */
export const ANTIGRAVITY_NEW_MODEL = /^gemini-4-(?:neon|hydrogen)-/;

/**
 * Gemini 4 Argon comes with exactly the plans that have Neon and Hydrogen (paid Google AI Pro, Ultra and Enterprise,
 * antigravity.google/docs/models): a listing with Argon and neither of them came from an older CLI.
 */
export const ANTIGRAVITY_PAID_MODEL = /^gemini-4-argon-/;

/** The CLI lists other makers' models too (Claude, GPT-OSS); the Gemini plan offers Gemini only. */
export const isAntigravityGemini = (id: string) => id.startsWith("gemini-");

/** An Antigravity model's name from the fallback list (`gemini-4-argon-high` → "Gemini 4 Argon (High)"), else the slug. */
export const antigravityLabel = (id: string) => ANTIGRAVITY_MODELS.find((m) => m.id === id)?.label ?? id;

/** An Antigravity slug's thinking level, its last word (`…-neon-xhigh` → `xhigh`): a slug naming one takes no `--effort`. */
export const ANTIGRAVITY_LEVEL = /-(?:low|medium|high|xhigh)$/;

/** An Antigravity slug's model in the catalog: `gemini-4-argon-high` → `gemini-4-argon`. */
export const antigravityBaseModel = (slug: string) => slug.replace(ANTIGRAVITY_LEVEL, "");

/**
 * A CLI's version as three numbers, found anywhere in its `--version` line (`agy 1.5.0`, `1.5.14`); null without one.
 * At most nine digits a part: the line comes from the computer, and an unbounded run of digits is slow to search.
 */
export function cliVersionOf(line: string | null | undefined): [number, number, number] | null {
  const found = /(\d{1,9})\.(\d{1,9})\.(\d{1,9})/.exec(line ?? "");
  if (!found) return null;
  const [, major, minor, patch] = found;
  return [Number(major), Number(minor), Number(patch)];
}

/** Whether a `--version` line is `min` (`1.5.13`) or newer; null when the line names no version. */
export function cliVersionAtLeast(line: string | null | undefined, min: string): boolean | null {
  const have = cliVersionOf(line);
  const need = cliVersionOf(min);
  if (!have || !need) return null;
  const at = have.findIndex((part, i) => part !== need[i]);
  return at < 0 || (have[at] as number) > (need[at] as number);
}
