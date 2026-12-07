/** Text Postgres takes: its text and jsonb refuse NUL and lone UTF-16 surrogates. */

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** `text` without NUL or a lone surrogate. */
export const pgSafeText = (text: string) => text.replaceAll("\0", "").replace(LONE_SURROGATE, "");

/** `JSON.stringify` with every string and key in it `pgSafeText`, for a jsonb write that must never fail on its text. */
export function pgSafeStringify(value: unknown): string {
  return JSON.stringify(value, (_key, item) => {
    if (typeof item === "string") return pgSafeText(item);
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    const keys = Object.keys(item);
    // Keys come from third parties too (MCP structuredContent): the object is rebuilt only when one needs it.
    if (keys.every((key) => pgSafeText(key) === key)) return item;
    return Object.fromEntries(keys.map((key) => [pgSafeText(key), (item as Record<string, unknown>)[key]]));
  });
}

/** A JSON value as `pgSafeStringify` writes it. */
export function pgSafeJson<T>(value: T): T {
  const json = pgSafeStringify(value) as string | undefined;
  return json === undefined ? value : JSON.parse(json);
}
