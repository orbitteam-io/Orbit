/**
 * The models ChatGPT's Fast mode serves (developers.openai.com/api/docs/guides/fast-mode; ids as Codex lists them in its
 * `service_tiers`, codex-cli 0.166.0; GPT-6.2 Sol and Astra from the guide and the pricing page's Fast table,
 * 2026-11-17). For any other model Codex drops the tier without a word.
 */
export const FAST_MODE_MODELS: readonly string[] = [
  "gpt-6.2-sol",
  "gpt-6.2-astra",
  "gpt-6.1-sol",
  "gpt-6.1-terra",
  "gpt-6-astra",
  "gpt-6-sol",
  "gpt-6-luna",
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
];

/**
 * Whether Velocidade (ADR 0149) means anything for this brain, sign-in and model. Codex on a ChatGPT sign-in (not a
 * plan's key) with a model on the list, its default (none) or `auto` (every model "Automático" picks is listed). The
 * Devin CLI (ADR 0253) always: a model's faster variant where its listing has one, else its standard one.
 */
export function speedFits(o: { kind: string; provider?: string | null; model?: string | null }): boolean {
  if (o.kind === "devin") return true;
  if (o.kind !== "codex" || o.provider) return false;
  return !o.model || o.model === "auto" || FAST_MODE_MODELS.includes(o.model);
}
