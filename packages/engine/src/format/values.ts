/** Reading values that may hold anything: stored JSON, a third party's answer, a measure. */

/** The strings of an untrusted value: its string items when it is an array, else none. */
export const stringsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** `value` when it is a whole number from `min` to `max`, else null: a stored hour or weekday that may hold anything. */
export function wholeIn(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  return value >= min && value <= max ? value : null;
}

/** `value` when it is a finite number from `min` to `max`, else null: a stored measure that may hold anything. */
export function numberIn(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value >= min && value <= max ? value : null;
}

/** A measure the database worked out, to the nearest whole; null where it measured nothing. */
export const wholeOrNull = (value: unknown): number | null =>
  value === null || value === undefined ? null : Math.round(Number(value));

/** A JSON object, never an array: what Postgres's `jsonb_typeof` calls `object`. */
export const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What sits at a dot path in a JSON value (`conversation.id`, `items.0.id`), else undefined. */
export function valueAtPath(value: unknown, path: string): unknown {
  let at = value;
  for (const key of path.split(".")) {
    at = at && typeof at === "object" ? (at as Record<string, unknown>)[key] : undefined;
  }
  return at;
}

/** The value under `key`, made and kept the first time it is asked for. */
export function getOrMake<K, V>(map: Map<K, V>, key: K, make: () => V): V {
  const kept = map.get(key);
  if (kept !== undefined) return kept;
  const made = make();
  map.set(key, made);
  return made;
}

/**
 * The `p` quantile (0..1) of `values` by nearest rank: the smallest of them that a `p` share of them don't exceed;
 * 0 for none.
 */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(p * sorted.length)));
  return sorted[rank - 1] as number;
}
