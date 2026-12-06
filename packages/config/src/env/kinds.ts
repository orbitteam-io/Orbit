import { isIP } from "node:net";
import { z } from "zod";

/*
 * The shapes environment variables come in, so each declaration reads as what it is: a switch, a count, an address,
 * a list. Each builder returns the zod schema `loadConfig` parses the raw string with.
 */

/** How one variable is declared. Every variable Orbit reads has exactly one (ADR 0004). */
export interface EnvVarDefinition {
  /** Parses the raw string; a `.default()` makes the variable optional. */
  schema: z.ZodType;
  /** What `.env.example` says about it, written for whoever runs the server. */
  description: string;
  /** The heading it goes under in `.env.example`. */
  section:
    | "Server"
    | "Database"
    | "Security"
    | "Sign-in"
    | "Agents"
    | "Connectors"
    | "Search"
    | "Chat"
    | "Storage"
    | "Sandbox"
    | "Email"
    | "Composio"
    | "Email for agents"
    | "Push"
    | "Operator"
    | "Chat surfaces"
    | "Usage report"
    | "Observability";
  /** A sample value for the docs, never a real secret. */
  example?: string;
  /** Never logged, masked wherever settings are shown. */
  secret?: boolean;
}

/** Declarations of one section, keeping each one's literal schema type for `Config`. */
export type Declared = Record<string, EnvVarDefinition>;

/** Any text, unset by default. */
export const optionalText = () => z.string().optional();

/** A switch written `true`/`false` (also `1`/`0`, `yes`/`no`, `on`/`off`), with its value when unset. */
export const flag = (whenUnset: boolean) => z.stringbool().default(whenUnset);

/** A whole number of at least `min`, with its value when unset. */
export const wholeNumber = (min: number, whenUnset: number) => z.coerce.number().int().min(min).default(whenUnset);

/** A whole number from `min` to `max`, with its value when unset. */
export const wholeNumberUpTo = (min: number, max: number, whenUnset: number) =>
  z.coerce.number().int().min(min).max(max).default(whenUnset);

/** A whole number of at least `min`, unset by default. */
export const optionalWholeNumber = (min: number) => z.coerce.number().int().min(min).optional();

/** An absolute URL, unset by default. */
export const optionalUrl = () => z.url().optional();

/** A comma-separated value split into its trimmed, non-empty entries; unset stays undefined. */
export const splitList = (tidy: (entry: string) => string = (entry) => entry.trim()) =>
  z
    .string()
    .optional()
    .transform((value) => value?.split(",").map(tidy).filter(Boolean));

/**
 * A comma-separated list, each entry trimmed and passed through `normalize`, empty ones dropped, then every entry
 * checked by `ok`. Unset is an empty list.
 */
export const checkedList = (ok: (entry: string) => boolean, message: string, normalize = (entry: string) => entry) =>
  z
    .string()
    .optional()
    .transform((value) =>
      (value ?? "")
        .split(",")
        .map((entry) => normalize(entry.trim()))
        .filter(Boolean),
    )
    .refine((entries) => entries.every(ok), message);

/** A model id such as `claude-sonnet-5-5` (prices live in `@cyryx-orbit/providers`). */
export const modelId = () => z.string().regex(/^[a-z0-9][a-z0-9.-]*$/, "must be a model id such as claude-sonnet-5-5");

/** A web origin and nothing more (http or https, host, port): what a browser sends as `Origin`. */
export function isOrigin(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return ["http:", "https:"].includes(url.protocol) && url.origin === value;
}

/** Dot-separated labels of letters, digits and inner hyphens, two labels at least. */
const DOTTED_HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** A host name, or `*.` before a suffix of two labels or more (never a whole top-level domain); never an address. */
export const allowedHost = (entry: string) => {
  if (isIP(entry)) return false;
  return DOTTED_HOST.test(entry.startsWith("*.") ? entry.slice(2) : entry);
};

/** An IPv4 or IPv6 address alone, or with a prefix length within its family's bits. */
export function allowedRange(entry: string): boolean {
  const parts = entry.split("/");
  if (parts.length > 2) return false;
  const [address = "", bits] = parts;
  const family = isIP(address);
  if (family === 0) return false;
  if (bits === undefined) return true;
  return /^\d{1,3}$/.test(bits) && Number(bits) <= (family === 6 ? 128 : 32);
}

/** A Sentry DSN, `https://<public key>@<host>/<project id>`. */
export const sentryDsn = () =>
  z
    .string()
    .regex(
      /^https?:\/\/[^@/\s]+@[^/\s]+\/(?:[^\s]*\/)?\d+$/,
      "must be a DSN such as https://<key>@errors.example.com/1",
    );

/** `host=secret` pairs, comma-separated: a bare lower-case host name, then a secret of 32 characters or more. */
const HOST = "[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*";
const PAIR = `${HOST}=[^\\s,]{32,}`;
export const HOST_SECRET_PAIRS = new RegExp(`^${PAIR}(?:,${PAIR})*$`);

/** Text read by `parse` (a key file, a JSON key): its result, or the error it throws as the variable's problem. */
export const parsedBy = <T>(parse: (raw: string) => T) =>
  z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (value === undefined) return value;
      try {
        return parse(value);
      } catch (error) {
        ctx.addIssue({ code: "custom", message: (error as Error).message });
        return z.NEVER;
      }
    });
