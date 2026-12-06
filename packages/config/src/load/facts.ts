import type { z } from "zod";
import { type Config, envVars } from "../schema";

/* Safe views of a loaded config: for the log, and for a problem report. */

/** A copy of the config fit for a log line: every secret masked. */
export function redactConfig(config: Config): Record<string, unknown> {
  const shown: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(config)) {
    const declared = envVars[name as keyof typeof envVars] as { secret?: boolean };
    shown[name] = declared.secret ? "********" : value;
  }
  return shown;
}

/** Settings a problem report gives by value: modes, never anything a person typed. */
const MODES = new Set(["TELEMETRY", "INSTALL_MODE", "NODE_ENV", "LOG_LEVEL", "MACHINE_PROVISIONING"]);

/** Whether a setting holds what it would hold unset. */
function atDefault(schema: z.ZodType, value: unknown): boolean {
  const unset = schema.safeParse(undefined);
  if (!unset.success) return value === undefined || value === "";
  return JSON.stringify(unset.data) === JSON.stringify(value);
}

/** How `PUBLIC_URL` is reached, without its host: `loopback`, `https` or `http`. */
function reachOf(publicUrl: string): string {
  const url = new URL(publicUrl);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]") return "loopback";
  return url.protocol === "https:" ? "https" : "http";
}

/**
 * The settings changed from their defaults, for a problem report: `config.<NAME>: "set"` and never the value (a few
 * modes excepted), plus `config.publicUrl` as `https`, `http` or `loopback`, never the host.
 */
export function configFacts(config: Config): Record<string, string> {
  const facts: Record<string, string> = {};
  const values = config as Record<string, unknown>;
  for (const [name, declared] of Object.entries(envVars)) {
    if (name === "PUBLIC_URL") continue;
    const value = values[name];
    if (atDefault(declared.schema as z.ZodType, value)) continue;
    facts[`config.${name}`] = MODES.has(name) && typeof value === "string" ? value : "set";
  }
  facts["config.publicUrl"] = reachOf(config.PUBLIC_URL);
  return facts;
}
