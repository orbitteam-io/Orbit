import { and, eq, isNull, ne, schema } from "@cyryx-orbit/db";
import { type AiStatusDeps, agentAiState } from "./ai-status";
import { setAgentBrain } from "./brain-settings";
import { isComputerBrain } from "./brains/types";

/**
 * A plan its owner just put on one of their agents thinks for their other agents that have no AI at all, as an API key
 * does for every agent without one: someone who signs in to their Claude or ChatGPT plan once expects it to serve the
 * agents they made, not only the one whose dialog was open. Only the owner's own agents on the plan's computer, that
 * never chose an AI (no computer brain, no key of their own) and can't think now; each goes through `setAgentBrain`,
 * so its rules and its audit are the same as a change made by hand. An account made for one agent (`shared` false) stays
 * with it. Returns the agents that now think with it.
 */
export async function sharePlanWithOwnAgents(
  deps: AiStatusDeps & { db: Parameters<typeof setAgentBrain>[0]["db"] },
  userId: string,
  orgId: string,
  agentId: string,
): Promise<string[]> {
  const { agents, machineAccounts } = schema;
  const [agent] = await deps.db
    .select()
    .from(agents)
    .where(and(eq(agents.orgId, orgId), eq(agents.id, agentId), isNull(agents.archivedAt)));
  if (!agent?.brain || !isComputerBrain(agent.brain) || !agent.brainAccountId || agent.ownerUserId !== userId)
    return [];
  const [account] = await deps.db
    .select()
    .from(machineAccounts)
    .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, agent.brainAccountId)));
  if (!account?.shared || account.status !== "active") return [];
  const others = await deps.db
    .select()
    .from(agents)
    .where(
      and(
        eq(agents.orgId, orgId),
        eq(agents.ownerUserId, userId),
        eq(agents.machineId, account.machineId),
        ne(agents.id, agentId),
        isNull(agents.archivedAt),
        isNull(agents.builtin),
        isNull(agents.credentialId),
      ),
    );
  const given: string[] = [];
  for (const other of others) {
    if (other.brain && other.brain !== "model") continue;
    if ((await agentAiState(deps, other)).state !== "no_ai") continue;
    try {
      await setAgentBrain(
        { db: deps.db },
        userId,
        orgId,
        other.id,
        { brain: agent.brain, account: account.id },
        { remember: false, audit: { via: "plan_shared", from: agentId } },
      );
      given.push(other.id);
    } catch {
      // Its own rules refused it (its model, its computer): it keeps what it had, and its card still asks for an AI.
    }
  }
  return given;
}
