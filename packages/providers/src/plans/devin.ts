/*
 * The Devin CLI (ADR 0253): its model families, and which variant of a family a turn runs.
 */

/**
 * Model families (each a `family_uid`) for when no account on the computer listed any yet (`devin models list` asks
 * Cognition, so nothing before a sign-in). A family runs at the level the agent's effort names (`devinVariant`); with
 * none chosen the CLI's default runs. Copied from `devin models list --format json` on a Devin Pro account (CLI
 * 3000.14.30821, 2026-11-22); the accounts' own listing comes first wherever the runner reports one.
 */
export const DEVIN_MODELS: readonly { id: string; label: string; free?: boolean }[] = [
  { id: "adaptive", label: "Adaptive" },
  { id: "swe-2", label: "SWE-2", free: true },
  { id: "swe-2-flash", label: "SWE-2 Flash", free: true },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2" },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { id: "gpt-6-2-sol", label: "GPT-6.2 Sol" },
  { id: "gemini-4-neon", label: "Gemini 4 Neon" },
];

/** The levels a variant's id may end with, least thinking first (`claude-opus-5-5-xhigh`). */
export const DEVIN_LEVELS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type DevinLevel = (typeof DEVIN_LEVELS)[number];

const levelRank = (word: string | undefined) => (DEVIN_LEVELS as readonly (string | undefined)[]).indexOf(word);
const asLevel = (word: string | undefined): DevinLevel | undefined =>
  levelRank(word) >= 0 ? (word as DevinLevel) : undefined;

/** The word that marks a faster serving: Anthropic's Fast mode, OpenAI's priority tier, SWE-2's Lightning. */
const FASTER = /-(?:fast|priority|lightning)$/;

/**
 * A variant id read as its level and whether it is a faster serving: `gpt-6-sol-high-priority` is high and fast,
 * `claude-opus-4-6-thinking` has no level. A Fusion variant (`fusion-<main>-sidekick-<helper>`) reads as its main model.
 */
export function devinVariantOf(uid: string): { level?: DevinLevel; fast: boolean } {
  const withoutFusion = uid.startsWith("fusion-") ? uid.slice("fusion-".length) : uid;
  const [main = ""] = withoutFusion.split("-sidekick-", 1);
  const fast = FASTER.test(main);
  const lastWord = /-([a-z]+)$/.exec(main.replace(FASTER, ""))?.[1];
  const level = asLevel(lastWord);
  return level ? { level, fast } : { fast };
}

type Read = { uid: string; level?: DevinLevel; fast: boolean };

/** Of `items`, the first whose rank beats every other's by `better`; undefined for none. */
function best(items: readonly Read[], better: (a: number, b: number) => boolean): Read | undefined {
  let found: Read | undefined;
  for (const item of items) if (!found || better(levelRank(item.level), levelRank(found.level))) found = item;
  return found;
}

/**
 * The variant a Devin turn runs: of a family's variants (in the CLI's order, its default first), the one at the
 * agent's effort, else the nearest level below, else the nearest above; then its faster serving when the agent answers
 * fast and one exists. A family whose variants name no level runs its first. Null for a family with no variants.
 */
export function devinVariant(variants: readonly string[], effort?: string, fast = false): string | null {
  const read: Read[] = variants.map((uid) => ({ uid, ...devinVariantOf(uid) }));
  const standard = read.filter((v) => !v.fast);
  const pool = standard.length > 0 ? standard : read;
  let chosen = pool[0];
  if (!chosen) return null;
  const want = asLevel(effort);
  if (want) {
    const at = levelRank(want);
    const leveled = pool.filter((v) => v.level);
    chosen =
      leveled.find((v) => v.level === want) ??
      best(
        leveled.filter((v) => levelRank(v.level) < at),
        (a, b) => a > b,
      ) ??
      best(
        leveled.filter((v) => levelRank(v.level) > at),
        (a, b) => a < b,
      ) ??
      chosen;
  }
  const picked = chosen;
  if (fast) {
    const faster = read.find((v) => v.fast && v.level === picked.level && v.uid.startsWith(picked.uid));
    if (faster) return faster.uid;
  }
  return picked.uid;
}

/**
 * The Fusion variants the Devin plan offers: each main model with SWE-2 Medium as its helper, the helper Cognition
 * serves at no cost, one model per main family (`fusion-claude-opus-5.5`). The other helpers are left out: hundreds of
 * pairs no picker could show.
 */
export const DEVIN_FUSION_HELPER = "-sidekick-swe-2-medium";
