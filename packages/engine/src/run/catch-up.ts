/**
 * A catch-up's check (`catch-up-triage.ts`), the stage before the context of a run back from a long wait on its plan
 * or budget: one Gyro call per asker on whether what they asked is still open. The run ends quietly only when every
 * ask was closed by a source code checks; in any doubt the agent runs, told what was found.
 */

import type { PubSub } from "@cyryx-orbit/adapters";
import { and, type Database, type Executor, eq, schema, sql } from "@cyryx-orbit/db";
import { inMission } from "../auto-model";
import {
  askCatchUp,
  CATCH_UP_CLOSE_AT,
  type ClosedNote,
  catchUpBar,
  catchUpDecision,
  overruledHere,
  type TriageRecord,
  type TriageSnapshot,
  type TriageVerdict,
  triageBrief,
  triageGate,
  triageRecordOf,
  triageSnapshot,
} from "../catch-up-triage";
import type { Judge } from "../judge";
import { notifyCatchUpClosed, notifyCatchUpClosedAsker } from "../notification-producers";
import { type AgentRun, addRunStep, transitionRun } from "../runs";
import { usageWaitClosed } from "../usage-pause";

const { agentRuns } = schema;

/** What the check found: the record kept on the run, the verdict when Gyro answered, and the agent's brief. */
export interface CatchUpTriage {
  snapshot: TriageSnapshot | null;
  record: TriageRecord | null;
  verdict: TriageVerdict | null;
  /** The brief for the agent's catch-up block, the one it had at the claim when the check changed nothing. */
  brief: string | undefined;
}

/**
 * Checks a catch-up's asks. A gate (`triageGate`) may skip Gyro (a mission, an ask answered anyway in the last days,
 * no calibrated judge, a fresh verdict to reuse); otherwise Gyro's answers become a verdict against the workspace's
 * bar. A failed call keeps the facts and runs the agent.
 */
export async function triageCatchUp(
  db: Database,
  judge: Judge,
  run: AgentRun,
  trigger: { createdAt: Date },
  agent: { id: string; name: string },
  since: number,
  prior: TriageRecord | undefined,
): Promise<CatchUpTriage> {
  let brief = prior?.brief;
  const snapshot = await triageSnapshot(db, run, trigger, agent.name, since).catch(() => null);
  const gate = snapshot
    ? triageGate({
        snapshot,
        prior,
        mission: await inMission(db, run).catch(() => false),
        overruled: await overruledHere(db, run).catch(() => true),
        noGyro: judge.name === "llm",
      })
    : ({ skip: "skipped_rule" } as const);
  const at = Date.now();
  const base = { calls: prior?.calls ?? 0, ...(prior?.busyRetries ? { busyRetries: prior.busyRetries } : {}) };
  let record: TriageRecord | null = null;
  let verdict: TriageVerdict | null = null;
  if (gate && "skip" in gate) {
    record = { at, outcome: gate.skip, ...base };
    brief = snapshot ? triageBrief(snapshot, null) || undefined : undefined;
  } else if (!gate && snapshot) {
    const bar = await catchUpBar(db, run.orgId).catch(() => CATCH_UP_CLOSE_AT);
    const facts = { at, bar, judge: judge.name, calls: base.calls + 1, seenThrough: snapshot.latest };
    try {
      const answers = await askCatchUp(judge, snapshot, { orgId: run.orgId, agentId: agent.id, runId: run.id });
      verdict = catchUpDecision(answers, snapshot, bar);
      brief = triageBrief(snapshot, verdict) || undefined;
      record = triageRecordOf(verdict, { ...facts, ...base, calls: facts.calls }, brief ?? "");
    } catch {
      brief = triageBrief(snapshot, null) || undefined;
      record = { ...base, ...facts, outcome: "judge_error" };
    }
  }
  return { snapshot, record, verdict, brief };
}

/** Keeps a check's record on the run (`transcript.catchUpTriage`), with a context step that leaves its brief out. */
export async function keepCatchUpTriage(
  db: Database,
  run: Pick<AgentRun, "id" | "orgId">,
  record: TriageRecord,
): Promise<void> {
  const { brief: _, ...step } = record;
  await addRunStep(db, run, "context", { catchUpTriage: step }).catch(() => {});
  await db
    .update(agentRuns)
    .set({ transcript: withTriage(record) })
    .where(eq(agentRuns.id, run.id))
    .catch(() => {});
}

const withTriage = (record: TriageRecord) =>
  sql`jsonb_set(coalesce(${agentRuns.transcript}, '{}'::jsonb), '{catchUpTriage}', ${JSON.stringify(record)}::jsonb)`;

/**
 * Ends a run whose every ask was closed, as compare-and-set: a message that joined while Gyro answered makes it run
 * instead (null). The run is done with its record kept.
 */
export async function endCaughtUp(
  db: Database,
  run: Pick<AgentRun, "id" | "pendingMessageIds">,
  record: TriageRecord,
): Promise<unknown | null> {
  const pending = run.pendingMessageIds;
  return db.transaction(async (tx: Executor) => {
    const [cleared] = await tx
      .update(agentRuns)
      .set({ pendingMessageIds: [] })
      .where(
        and(
          eq(agentRuns.id, run.id),
          eq(agentRuns.status, "running"),
          sql`${agentRuns.pendingMessageIds} = ${`{${pending.join(",")}}`}::uuid[]`,
        ),
      )
      .returning({ id: agentRuns.id });
    if (!cleared) return null;
    return transitionRun(tx, run.id, "running", "done", { error: null, transcript: withTriage(record) });
  });
}

/**
 * After a run ended caught up: its wait's note says what closed it, the wait's owners hear it, and an asker hears it
 * when someone else was credited, so a wrong skip reaches whoever would miss the answer.
 */
export async function tellCaughtUp(
  deps: { db: Database; pubsub?: PubSub },
  run: Pick<AgentRun, "id" | "orgId" | "channelId" | "createdAt">,
  agent: { id: string; name: string },
  closed: ClosedNote,
  found: { snapshot: TriageSnapshot; verdict: TriageVerdict },
  where: { channel: { kind: string; name: string | null } | null; waitKey: string | null | undefined },
): Promise<void> {
  const note = await usageWaitClosed(deps, run, closed as unknown as Record<string, unknown>).catch(() => null);
  if (!note) return;
  const nd = { db: deps.db, pubsub: deps.pubsub };
  const at = { channelId: run.channelId, threadId: note.threadId, messageId: note.id };
  if (where.waitKey)
    await notifyCatchUpClosed(nd, {
      orgId: run.orgId,
      agentId: agent.id,
      agentName: agent.name,
      waitKey: where.waitKey,
      askers: closed.askers,
      ...at,
    }).catch(() => {});
  const { channel } = where;
  const label = channel && channel.kind !== "dm" && channel.name ? `#${channel.name}` : null;
  for (const a of found.verdict.askers) {
    const who = found.snapshot.participants.find((p) => p.key === a.who);
    if (!who || (who.kind === "person" && who.id === a.userId)) continue;
    if (a.reason !== "solved" && a.reason !== "task_canceled") continue;
    await notifyCatchUpClosedAsker(nd, {
      orgId: run.orgId,
      userId: a.userId,
      agentId: agent.id,
      runId: run.id,
      reason: a.reason,
      who: who.name,
      label,
      ...at,
    }).catch(() => {});
  }
}
