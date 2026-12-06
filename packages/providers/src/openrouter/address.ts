/**
 * OpenRouter (ADR 0087): one key for many makers' models, over OpenAI's Chat Completions. Its models come from its
 * public list, read at run time with no key and kept in memory; nothing about it is stored.
 */
export const OPENROUTER_API = "https://openrouter.ai/api/v1";

/** How OpenRouter credits the app: the product's name and site, never a self-hosted server's own address. */
export const ATTRIBUTION = { "HTTP-Referer": "https://orbitteam.io", "X-OpenRouter-Title": "Orbit" };

/** OpenRouter's reasoning efforts, strongest first, as its list names them. */
export const EFFORTS = ["max", "xhigh", "high", "medium", "low", "minimal", "none"] as const;
export type Effort = (typeof EFFORTS)[number];

export type Raw = Record<string, unknown>;

/** A plain JSON object, or null for anything else (arrays included): the list and the answers are outside data. */
export function objectOf(value: unknown): Raw | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Raw;
}

/** The strings of a JSON array, nothing for anything else. */
export function stringsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}
