/**
 * The second stage of a run's job (`executeRun`), right after its claim: whether the workspace and the agent may work
 * at all now, and the tool context every later stage shares.
 */

import type { Executor } from "@cyryx-orbit/db";
import type { Transcript } from "../executor";
import { getMessage } from "../messages";
import type { AgentRun } from "../runs";
import { billingHold, standingRefusal } from "../standing";
import type { ToolContext } from "../tools/types";

/**
 * Why a claimed run may not start (`standing.ts`: a workspace on hold or suspended, or this agent held), or null.
 *
 * - `keep`: a billing hold, with a person's own message to answer. The agent's card says so and the message is
 *   answered once the plan is in place.
 * - `end`: anything else, and any hold for background work or an agent's call, which keep nobody's message: the run
 *   ends here with the hold's own words.
 */
export async function startRefusal(
  db: Executor,
  run: Pick<AgentRun, "orgId" | "agentId" | "background" | "triggerMessageId">,
): Promise<{ keep: true } | { keep: false; message: string } | null> {
  const refusal = await standingRefusal(db, run.orgId, run.agentId);
  if (!refusal) return null;
  if (run.background || (await billingHold(db, run.orgId)) === null) return { keep: false, message: refusal.message };
  const trigger = await getMessage(db, run.orgId, run.triggerMessageId);
  return trigger?.authorType === "person" ? { keep: true } : { keep: false, message: refusal.message };
}

/**
 * The tool context of a claimed run. A resumed run keeps what it had: the tool groups it loaded (so its list and the
 * prompt cache stay the same) and what it thought with, which an action a person approved, run before this claim
 * settles the brain again, tells its server (ADR 0181).
 */
export function runToolContext(
  db: ToolContext["db"],
  run: Pick<
    AgentRun,
    | "id"
    | "orgId"
    | "agentId"
    | "channelId"
    | "threadRootId"
    | "triggerMessageId"
    | "replyInThread"
    | "background"
    | "transcript"
  >,
  signal: AbortSignal,
  sealed: boolean,
): ToolContext {
  const kept = run.transcript as unknown as Transcript | null;
  return {
    db,
    orgId: run.orgId,
    agentId: run.agentId,
    runId: run.id,
    channelId: run.channelId,
    threadRootId: run.threadRootId,
    triggerMessageId: run.triggerMessageId,
    replyInThread: run.replyInThread,
    signal,
    loadedGroups: kept?.toolGroups ?? null,
    ...(run.background ? { background: true } : {}),
    ...(sealed ? { confidential: true } : {}),
    ...(kept?.thinksWith ? { thinksWith: kept.thinksWith } : {}),
  };
}
