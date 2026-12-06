/**
 * Command-line options (each also readable from an `ORBIT_SETUP_*` variable), and small helpers for the text the
 * setup prints.
 */
import { parseArgs } from "node:util";
import {
  domainProblem,
  emailFromProblem,
  hostnameProblem,
  httpUrlProblem,
  normalizeDomain,
  smtpUrlProblem,
  tagProblem,
  tailscaleKeyProblem,
} from "./answers";
import {
  DEFAULT_TAG,
  DEFAULT_TIMEOUT_S,
  EMAIL_CHOICES,
  type EmailChoice,
  isOneOf,
  NETWORKS,
  ON_OFF,
  type OnOff,
  YES_NO,
  type YesNo,
} from "./basics";
import { gyroKeyProblem } from "./gyro";
import { parseRequirements, REQUIREMENTS, type Requirement } from "./requirements";

export interface Options {
  network?: (typeof NETWORKS)[number];
  tailscaleKey?: string;
  tailscaleTag: string;
  hostname?: string;
  domain?: string;
  email?: EmailChoice;
  smtpUrl?: string;
  emailApiKey?: string;
  emailApiUrl?: string;
  emailFrom?: string;
  computer?: YesNo;
  computerCommands?: YesNo;
  /** `--requirements`: what to install for the agents without asking (`[]` installs nothing); absent means ask. */
  requirements?: Requirement[];
  telemetry?: OnOff;
  gyroKey?: string;
  start: boolean;
  tailscaleStatus?: string;
  timeout: number;
  dryRun: boolean;
  json: boolean;
  help: boolean;
}

const TEXT_OPTIONS = [
  "network",
  "tailscale-key",
  "tailscale-tag",
  "hostname",
  "domain",
  "email",
  "smtp-url",
  "email-api-key",
  "email-api-url",
  "email-from",
  "computer",
  "computer-commands",
  "requirements",
  "telemetry",
  "gyro-key",
  "tailscale-status",
  "timeout",
] as const;
const FLAG_OPTIONS = ["no-start", "dry-run", "json", "help"] as const;
type OptionName = (typeof TEXT_OPTIONS)[number] | (typeof FLAG_OPTIONS)[number];

type ArgSpec = { type: "string" | "boolean"; short?: string };
const SPEC: Record<string, ArgSpec> = {};
for (const name of TEXT_OPTIONS) SPEC[name] = { type: "string" };
for (const name of FLAG_OPTIONS) SPEC[name] = { type: "boolean" };
SPEC.help = { type: "boolean", short: "h" };

/** The environment variable for an option: `tailscale-key` is read from `ORBIT_SETUP_TAILSCALE_KEY`. */
export function envName(option: string): string {
  return `ORBIT_SETUP_${option.toUpperCase().replaceAll("-", "_")}`;
}

/** Checked like a typed answer, each against its own rule; a refusal is prefixed with the flag's name. */
const VALUE_CHECKS: ReadonlyArray<readonly [OptionName, (value: string) => string | null]> = [
  ["tailscale-key", tailscaleKeyProblem],
  ["tailscale-tag", tagProblem],
  ["hostname", hostnameProblem],
  ["domain", (value) => domainProblem(normalizeDomain(value))],
  ["smtp-url", smtpUrlProblem],
  ["email-api-url", httpUrlProblem],
  ["email-from", emailFromProblem],
  ["gyro-key", gyroKeyProblem],
];

/** Flags take precedence over `ORBIT_SETUP_*` variables. Every value is validated as a typed answer would be. */
export function parseOptions(
  argv: string[],
  env: Record<string, string | undefined>,
): { options: Options } | { error: string } {
  let given: Record<string, string | boolean | undefined>;
  try {
    given = parseArgs({ args: argv, options: SPEC, strict: true, allowPositionals: false }).values;
  } catch (error) {
    return { error: `${(error as Error).message}. Run with --help for the options.` };
  }
  const text = (name: OptionName): string | undefined => {
    const fromFlag = given[name];
    const raw = typeof fromFlag === "string" ? fromFlag : env[envName(name)];
    const trimmed = raw?.trim();
    return trimmed ? trimmed : undefined;
  };
  const flag = (name: OptionName): boolean =>
    given[name] === true || /^(1|true|yes)$/i.test(env[envName(name)]?.trim() ?? "");
  const oneOf = <T extends string>(name: OptionName, allowed: readonly T[]): T | undefined | null => {
    const value = text(name);
    if (value === undefined) return undefined;
    return isOneOf(value, allowed) ? value : null;
  };

  const network = oneOf("network", NETWORKS);
  if (network === null) return { error: "--network is tailscale, domain or local." };
  const email = oneOf("email", EMAIL_CHOICES);
  if (email === null) return { error: "--email is skip, smtp or api." };
  const computer = oneOf("computer", YES_NO);
  if (computer === null) return { error: "--computer is yes or no." };
  const commands = oneOf("computer-commands", YES_NO);
  if (commands === null) return { error: "--computer-commands is yes or no." };
  const requirementsText = text("requirements");
  const requirements = requirementsText === undefined ? undefined : parseRequirements(requirementsText);
  if (requirements === null) {
    return { error: `--requirements is all, none, or some of ${REQUIREMENTS.join(", ")} (comma-separated).` };
  }
  const telemetry = oneOf("telemetry", ON_OFF);
  if (telemetry === null) return { error: "--telemetry is on or off." };
  const timeoutText = text("timeout");
  const timeout = timeoutText === undefined ? DEFAULT_TIMEOUT_S : Number(timeoutText);
  if (!Number.isInteger(timeout) || timeout < 1) return { error: "--timeout is a number of seconds." };

  for (const [name, check] of VALUE_CHECKS) {
    const value = text(name);
    const problem = value === undefined ? null : check(value);
    if (problem) return { error: `--${name}: ${problem}` };
  }

  const options: Options = {
    tailscaleTag: text("tailscale-tag") ?? DEFAULT_TAG,
    start: !flag("no-start"),
    timeout,
    dryRun: flag("dry-run"),
    json: flag("json"),
    help: flag("help"),
  };
  if (network) options.network = network;
  if (email) options.email = email;
  if (computer) options.computer = computer;
  if (commands) options.computerCommands = commands;
  if (requirements) options.requirements = requirements;
  if (telemetry) options.telemetry = telemetry;
  const strings: ReadonlyArray<readonly [OptionName, keyof Options]> = [
    ["tailscale-key", "tailscaleKey"],
    ["hostname", "hostname"],
    ["smtp-url", "smtpUrl"],
    ["email-api-key", "emailApiKey"],
    ["email-api-url", "emailApiUrl"],
    ["email-from", "emailFrom"],
    ["gyro-key", "gyroKey"],
    ["tailscale-status", "tailscaleStatus"],
  ];
  for (const [name, key] of strings) {
    const value = text(name);
    if (value !== undefined) (options as unknown as Record<string, unknown>)[key] = value;
  }
  const domain = text("domain");
  if (domain !== undefined) options.domain = normalizeDomain(domain);
  return { options };
}

/** Capitalises a refusal so it reads as a sentence on its own (option errors start lowercase after `--flag: `). */
export function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * A command's output line as shown beneath a wait: terminal escapes removed, and a leading Orbit mark removed in
 * either form (the symbol, or its ASCII stand-in followed by two spaces where the font lacks it).
 */
export function outputLine(line: string): string {
  return (
    line
      // biome-ignore lint/suspicious/noControlCharactersInRegex: removing terminal escapes is the point
      .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
      .replace(/^\s*(?:[◇◆●○▲■◒◐◓◑│]\s+|[ox?*!-] {2})?/u, "")
      .trim()
  );
}

/** The last line with any words in a command's output, cleaned as `outputLine` does; usually a failure's reason. */
export function lastLine(output: string): string {
  const lines = output.split(/\r\n|\r|\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const cleaned = outputLine(lines[i] ?? "");
    if (cleaned) return cleaned;
  }
  return "";
}

/** Joins a step whose command sits on its own `\n$ ` line into one sentence, which is how `--json` reports it. */
export function plainStep(step: string): string {
  return step.replaceAll("\n$ ", " ");
}

/** An answer to a numbered list may be the item's number or the item itself (`2` or `domain`). */
export function resolveChoice<T extends string>(answer: string, values: readonly T[]): T | null {
  const typed = answer.trim().toLowerCase();
  if (/^\d+$/.test(typed)) {
    const byNumber = values[Number(typed) - 1];
    if (byNumber !== undefined) return byNumber;
  }
  return isOneOf(typed, values) ? typed : null;
}
