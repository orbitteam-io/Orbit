import type { AgentMailbox, AiStatus, CustomServer, MailAccount } from "@cyryx-orbit/client";

export interface RoutineSources {
  accountId?: string;
  connectionId?: string;
  /** The unchanged inbox template needs a readable mailbox even on a schedule. */
  inbox?: boolean;
}

interface RoutineChecks extends RoutineSources {
  agentId: string;
  ai?: AiStatus;
  accounts?: Pick<MailAccount, "id" | "status">[];
  access?: Pick<AgentMailbox, "accountId" | "level">[];
  servers?: Pick<CustomServer, "id" | "status">[];
}

function aiWarning({ ai, agentId }: RoutineChecks) {
  const agent = ai?.agents.find((a) => a.agentId === agentId);
  if (!agent) return;
  // A plan that works in chat may not serve background work. The reason belongs to the chat state.
  const state = agent.background ?? agent.state;
  if (state === "waiting") return "away";
  if (state !== "no_ai") return;
  if (agent.state !== state) return "background";
  switch (agent.reason) {
    case "no_computer":
      return "computer";
    case "computer_away":
    case "computer_failed":
      return "unavailable";
    case "runner_outdated":
      return "update";
    case "commands_off":
      return "commands";
    case "cli_missing":
    case "cli_failed":
      return "cli";
    case "not_signed_in":
      return "signIn";
    case "no_key":
      return "key";
    default:
      return "background";
  }
}

function sourceWarning({ accountId, connectionId, inbox, accounts, access, servers }: RoutineChecks) {
  if (connectionId) {
    if (servers?.find((s) => s.id === connectionId)?.status === "needs_reconnect") return "connector";
    return;
  }
  if (accountId) {
    const status = accounts?.find((a) => a.id === accountId)?.status;
    if (status === "needs_reconnect") return "mail";
    if (status === "pending") return "pending";
    return;
  }
  // Visibility is scoped to the viewer. A hidden account or a failed query isn't proof of disconnection.
  if (!inbox || !access || !accounts) return;
  const readable = access.filter((a) => a.level !== "none");
  if (!readable.length) return accounts.length ? "access" : "inbox";
  const states = readable.map((a) => accounts.find((m) => m.id === a.accountId)?.status);
  if (states.every((s) => s === "needs_reconnect")) return "mail";
  if (states.every((s) => s === "pending")) return "pending";
}

export function routinePreflight(checks: RoutineChecks) {
  return { ai: aiWarning(checks), source: sourceWarning(checks) } as const;
}
