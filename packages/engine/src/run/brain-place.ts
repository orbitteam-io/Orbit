/**
 * Where a run thinks, after `resolveBrain` chose its brain: a run that spilled to another computer (`spill.ts`) or went
 * on with the next account at its plan's limit thinks on there when it still can, else on its own, in a fresh session;
 * and an agent whose plan dropped its model hears which one this turn runs on.
 */

import { eq, schema } from "@cyryx-orbit/db";
import { droppedPlanModel, planModel, planOf } from "@cyryx-orbit/providers/plans";
import type { Agent } from "../agents";
import { runAsker } from "../ai-accounts/reply";
import { type BrainPlan, NO_AI_CODES } from "../brains/select";
import type { EngineDeps, Transcript } from "../executor";
import { notifyPlanModelDropped } from "../notification-producers";
import { isRightHand, rightHandPerson } from "../right-hand";
import type { AgentRun } from "../runs";
import { movedAccountPlan, spillPlan } from "../spill";
import { turnStaysOnItsComputer } from "../usage-pause";

const { agentRuns } = schema;

/**
 * The resumed run's plan, from the one `resolveBrain` gave. The transcript keeps where it went (`spill`,
 * `accountMove`) until it comes home, and `freshSession` once it starts one, so its earlier usage never makes that
 * session one to resume.
 */
export async function resumedBrainPlan(
  deps: EngineDeps,
  input: {
    agent: Agent;
    run: AgentRun;
    plan: BrainPlan;
    transcript: Transcript;
    /** The agent as its plan sees it (`thinkingAgent`): the right hand's owner is its plan's. */
    planAgent: () => Promise<Parameters<typeof movedAccountPlan>[1]>;
  },
): Promise<BrainPlan> {
  const { db } = deps;
  const { agent, run, transcript, planAgent } = input;
  let { plan } = input;
  // A run that spilled over thinks on in its session there; that computer gone, its own takes it in a fresh session
  // (the one there isn't on its disk), the conversation so far in its first prompt.
  const spilled = transcript.spill;
  const homeSession = plan.kind !== "model" ? plan.session : undefined;
  if (spilled && homeSession) {
    const there = await spillPlan(deps, agent, plan, spilled.to, homeSession);
    if (there) plan = there;
    else {
      const fresh = Bun.randomUUIDv7();
      await db.update(agentRuns).set({ brainSessionId: fresh }).where(eq(agentRuns.id, run.id));
      plan = { ...plan, session: { ...homeSession, id: fresh, resume: false } };
      delete transcript.spill;
    }
  }
  // A run that went on with the next account at its plan's limit thinks on there. That account gone or signed out,
  // the agent pinned to its own since, or its own account changed by a person: its own takes it, in a fresh session,
  // unless the plan cut a turn there after it worked (only that session may finish it).
  const moved = transcript.accountMove;
  if (moved && plan.kind !== "model" && plan.session) {
    const there =
      plan.account?.id === moved.from && !agent.brainAccountPinned
        ? await movedAccountPlan(
            deps,
            await planAgent(),
            plan,
            moved.to,
            isRightHand(agent) ? await rightHandPerson(db, agent, run) : null,
            isRightHand(agent) ? null : await runAsker(db, agent, run),
          )
        : null;
    const cut = transcript.interruptedTurn;
    const stays = turnStaysOnItsComputer(cut?.executed.length ?? 0, cut?.cause);
    if (there && (stays || !there.unavailable || !NO_AI_CODES.has(there.unavailable.code))) plan = there;
    else {
      const fresh = Bun.randomUUIDv7();
      await db.update(agentRuns).set({ brainSessionId: fresh }).where(eq(agentRuns.id, run.id));
      plan = { ...plan, session: { ...plan.session, id: fresh, resume: false } };
      delete transcript.accountMove;
      transcript.freshSession = fresh;
    }
  }
  // The run's earlier usage (on another account, in another session) doesn't make a fresh one a session to resume.
  if (plan.kind !== "model" && plan.session && transcript.freshSession === plan.session.id)
    plan = { ...plan, session: { ...plan.session, resume: false } };
  return plan;
}

/**
 * The agent's model left its plan's live list (`droppedPlanModel`), so this turn runs another: its owner hears it,
 * never silently. Only for the agent's own Claude Code plan, not a mission's.
 */
export async function tellDroppedPlanModel(
  deps: Pick<EngineDeps, "db" | "pubsub">,
  agent: Pick<Agent, "id" | "name" | "brain" | "brainModel">,
  run: Pick<AgentRun, "orgId">,
  plan: BrainPlan,
): Promise<void> {
  const dropped =
    plan.kind === "claude_code" && !plan.missionId && agent.brain === "claude_code"
      ? droppedPlanModel(plan.account?.provider, agent.brainModel)
      : null;
  const droppedFrom = dropped ? planOf(plan.account?.provider) : undefined;
  if (!dropped || !droppedFrom) return;
  await notifyPlanModelDropped(
    { db: deps.db, pubsub: deps.pubsub },
    {
      orgId: run.orgId,
      agentId: agent.id,
      agentName: agent.name,
      plan: droppedFrom.name,
      model: dropped,
      runs: planModel(droppedFrom, plan.model).label,
    },
  ).catch(() => {});
}
