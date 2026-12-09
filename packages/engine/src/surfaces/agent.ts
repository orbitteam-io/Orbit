import { and, type Database, eq, isNull, schema } from "@cyryx-orbit/db";
import type { Agent } from "../agents";
import { canTalkTo, speakerFor } from "../audience";
import { keplerFor } from "../right-hand-proactive";
import { closedRefusal, orgStanding } from "../standing";

/**
 * Who answers on a surface link (ADR 0281 addendum of 2026-12-09): the workspace's right hand when the link names no
 * agent, as every link did before, otherwise that agent, while it is the workspace's, not archived, not one of the
 * server's own built-in agents and one this person may talk to. Asked again on every message and every reply, so an
 * agent whose audience no longer takes the person stops answering there. Null when nobody may answer.
 */
export async function surfaceAgentFor(
  db: Database,
  orgId: string,
  userId: string,
  agentId: string | null,
): Promise<Agent | null> {
  if (!agentId) return keplerFor(db, orgId, userId);
  if (closedRefusal(await orgStanding(db, orgId))) return null;
  const { agents } = schema;
  const [agent] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.orgId, orgId), eq(agents.id, agentId), isNull(agents.archivedAt)));
  if (!agent || agent.builtin) return null;
  if (!canTalkTo(agent, userId, await speakerFor(db, orgId, userId))) return null;
  return agent;
}
