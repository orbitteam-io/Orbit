/**
 * Reading and editing a .env the way Docker Compose reads it. Edits are surgical: comments, blank lines and keys
 * the setup does not own are never touched.
 */
import { GUIDE_URL } from "./basics";

/** Written at the top of a .env that the setup creates from nothing. */
export const ENV_HEADER = `# Orbit settings, written by npx @cyryx-orbit/setup (running it again is safe). The guide:
# ${GUIDE_URL}. ORBIT_SECRET encrypts the keys stored in the
# database: back it up apart from the database, and never change it.
`;

/** `KEY=value`, optionally preceded by `export`; the key is group 1, the raw value group 2. */
const ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;

function keyOf(line: string): string | undefined {
  return ASSIGNMENT.exec(line)?.[1];
}

/** Characters that never need quoting in a Compose .env value. */
const BARE_VALUE = /^[\w@%+=:,./-]*$/;

/**
 * Quotes a value so that Compose reads back exactly what was written. Bare when it can be; single quotes when it has
 * no single quote of its own (Compose interpolates nothing inside them); double quotes as the last resort. Line
 * breaks are dropped because they would start a new assignment.
 */
export function quoteEnvValue(value: string): string {
  const oneLine = value.replace(/[\r\n]/g, "");
  if (BARE_VALUE.test(oneLine)) return oneLine;
  if (oneLine.indexOf("'") === -1) return `'${oneLine}'`;
  // Inside double quotes Compose would still expand a "$"; none of the values the setup writes carries both quotes.
  return `"${oneLine.replace(/[\\"]/g, (ch) => `\\${ch}`)}"`;
}

/** The inverse of `quoteEnvValue` for one raw value (already trimmed). */
export function unquoteEnvValue(raw: string): string {
  const first = raw.charAt(0);
  const quoted = raw.length > 1 && (first === '"' || first === "'") && raw.charAt(raw.length - 1) === first;
  if (!quoted) return raw.replace(/\s+#.*$/, ""); // an unquoted " #" begins a comment
  const body = raw.slice(1, -1);
  return first === "'" ? body : body.replace(/\\([\\"])/g, "$1");
}

/** Every assignment in the file. A key that appears twice keeps its later value, exactly as Compose does. */
export function envEntries(content: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of content.split("\n")) {
    const match = ASSIGNMENT.exec(line);
    const key = match?.[1];
    if (key) found.set(key, unquoteEnvValue((match[2] ?? "").trim()));
  }
  return found;
}

/** One key's value: null when the key is not in the file, "" when it is there but empty. */
export function envValue(content: string | null, key: string): string | null {
  const value = envEntries(content ?? "").get(key);
  return value === undefined ? null : value;
}

/**
 * Sets keys in place. The first line of each key takes the new value and any later duplicates are removed (so the
 * new value is the one Compose reads); keys the file lacks are appended at the end, followed by a newline.
 */
export function upsertEnv(content: string, entries: Record<string, string>): string {
  const pending = new Map(Object.entries(entries));
  const done = new Set<string>();
  const out: string[] = [];
  for (const line of content.split("\n")) {
    const key = keyOf(line);
    if (key === undefined || !pending.has(key)) {
      out.push(line);
      continue;
    }
    if (done.has(key)) continue;
    done.add(key);
    out.push(`${key}=${quoteEnvValue(pending.get(key) as string)}`);
  }
  const appended = [...pending.entries()].filter(([key]) => !done.has(key));
  if (appended.length === 0) return out.join("\n");
  while (out.length > 0 && out.at(-1) === "") out.pop();
  for (const [key, value] of appended) out.push(`${key}=${quoteEnvValue(value)}`);
  out.push("");
  return out.join("\n");
}

const TRUE_WORDS = new Set(["true", "1", "yes", "on", "y", "enabled"]);
const FALSE_WORDS = new Set(["false", "0", "no", "off", "n", "disabled"]);

/** A boolean setting read with the server's own vocabulary (Zod's `stringbool`); null when unset or unrecognised. */
export function envFlag(content: string | null, key: string): boolean | null {
  const word = (envValue(content, key) ?? "").trim().toLowerCase();
  if (TRUE_WORDS.has(word)) return true;
  if (FALSE_WORDS.has(word)) return false;
  return null;
}

/** A comma-separated setting as a list of its non-empty items. */
export function envList(content: string | null, key: string): string[] {
  const items: string[] = [];
  for (const part of (envValue(content, key) ?? "").split(",")) {
    const item = part.trim();
    if (item) items.push(item);
  }
  return items;
}

/** A tailnet address handed out by Tailscale: `https://<device>.<tailnet>.ts.net`. */
export function isTailnetUrl(url: string | null): boolean {
  return /^https:\/\/[^/]+\.ts\.net\/?$/i.test(url ?? "");
}

/** `http://localhost[:port]` or `http://127.0.0.1[:port]`. */
export function isLocalUrl(url: string | null): boolean {
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(url ?? "");
}
