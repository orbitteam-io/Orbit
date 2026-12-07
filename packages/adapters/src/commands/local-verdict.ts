import { type OutboundCode, outboundUrlProblem } from "../outbound-url";
import { deniedMessage } from "./deny";
import { ASK_IN_CHAT, PLAN_MESSAGE, SECRET_MESSAGE } from "./messages";
import type { CommandProfile, CommandScope } from "./paths";
import { commandCall, readOnlyCall, secretRead } from "./read-only";
import { simpleCommands } from "./shell";
import { programName } from "./words";

/** The web addresses among a curl's or wget's words, `--url=` taken off. */
function fetchedAddresses(argv: readonly string[]): string[] {
  const program = programName(argv[0] ?? "");
  if (program !== "curl" && program !== "wget") return [];
  return argv
    .slice(1)
    .map((word) => word.replace(/^--url=/, ""))
    .filter((word) => /^https?:\/\//i.test(word));
}

/** The addresses a call opens: WebFetch's `url`, every http(s) argument of a curl or wget. */
function outboundUrls(toolName: string, input: Record<string, unknown> | null | undefined): string[] {
  if (toolName === "WebFetch") {
    const url = input?.url;
    return typeof url === "string" ? [url] : [];
  }
  const command = commandCall(toolName, input)?.command;
  if (command === undefined) return [];
  return (simpleCommands(command) ?? []).flatMap(({ argv }) => fetchedAddresses(argv));
}

/**
 * An address a call would open that carries a key (`outboundUrlProblem` without the run's reads, which only the
 * server knows): refused before anything allows the call. Length alone refuses nothing here: presigned download
 * links (S3 session tokens, GCS signatures) run past a thousand characters, and with no reads known nothing could
 * tell a person's link from a smuggling one.
 */
export function outboundCallProblem(
  toolName: string,
  input: Record<string, unknown> | null | undefined,
): { code: OutboundCode; message: string } | null {
  for (const url of outboundUrls(toolName, input)) {
    const problem = outboundUrlProblem(url);
    if (problem !== null && problem.code !== "outbound.long") return problem;
  }
  return null;
}

export type LocalVerdict = { behavior: "allow" } | { behavior: "deny"; message: string; code: string } | null;

const refuse = (message: string, code: string): LocalVerdict => ({ behavior: "deny", message, code });

/**
 * What the computer decides by itself, before anyone is asked: the deny list and secrets are refused (`how`: what
 * the refusal says to do to ask a person), plain reads allowed; in a `plan` turn everything else is refused too. A
 * refusal's `code` uses the server's prompt codes (`never`, `secret`, `outbound.*`), and `policy` for a plan turn's.
 * Null: the server decides (`permission_prompt`: a mission's card, or code's rules for a run). The runner's prompt
 * tool for Claude Code and its answers to Codex's command approvals both start here; pushes come next there
 * (`approvalNeeded`).
 */
export function localVerdict(
  toolName: string,
  input: Record<string, unknown> | null | undefined,
  scope: CommandScope | undefined,
  profile: CommandProfile,
  how: string = ASK_IN_CHAT,
): LocalVerdict {
  const denied = deniedMessage(toolName, input, how);
  if (denied) return refuse(denied, denied === SECRET_MESSAGE ? "secret" : "never");
  const outbound = outboundCallProblem(toolName, input);
  if (outbound) return refuse(outbound.message, outbound.code);
  if (secretRead(toolName, input, scope)) return refuse(SECRET_MESSAGE, "secret");
  if (scope && readOnlyCall(toolName, input, scope, profile)) return { behavior: "allow" };
  if (profile === "plan") return refuse(PLAN_MESSAGE, "policy");
  return null;
}
