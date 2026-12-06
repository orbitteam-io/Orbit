/**
 * The first stage of a run's job (`executeRun`): taking the run. A job for one wait (a computer back, a grace, a plan
 * reset, room on a busy computer) goes on only while the run still waits on it, and only the head of its line asks
 * again; then the run is claimed, `queued` to `running` in one statement, or resumed from a pause once nothing it
 * waits on is still open. Whatever the claim learned about the wait it came back from is handed to the next stages.
 */

import { and, type Executor, eq, isNull, ne, or, schema, sql } from "@cyryx-orbit/db";
import { heldBehind } from "../approval-order";
import { CATCH_UP_AFTER_MS } from "../catch-up";
import { BUSY_RETRIES, BUSY_RETRY_MS, otherAgentAnswering } from "../catch-up-triage";
import { roomHead } from "../computer-queue";
import type { EngineDeps, Transcript } from "../executor";
import { keyLineGate } from "../key-line";
import { enqueue } from "../outbox";
import { missStaleRoutineRun } from "../routine-firing";
import { runState } from "../run-state";
import { type AgentRun, isTerminal, transitionRun } from "../runs";
import { SPILL_AFTER_MS, spillMayHelp } from "../spill";
import { USAGE_WAIT_CODES } from "../usage-pause";
import { pauseWorkTimer } from "../works";

const { agentQuestions, agentRuns, approvals, outbox, secretRequests } = schema;

/**
 * How often a run whose computer had no room for its turn asks again (the runner admits turns by room). It asks
 * until it runs: long work (ADR 0121) wakes through agent turns, and a dropped turn could end it halfway.
 */
export const COMPUTER_BUSY_RETRY_MS = 15_000;

/**
 * `wait`: the job resumes one wait for the computer (`waitingForBrain.waitId`); anything else is stale.
 * `jobId`: that job's row. `owned`: whether this claim still holds the job (`JobContext.owned`). `failed`: the run
 * gave up on an error that is the app's to fix (`JobContext.failed`).
 */
export type RunJobOptions = {
  finalAttempt: boolean;
  wait?: string;
  /** A parked wake's run: when the wake started waiting (`transcript.roomOrderSince`). */
  lineSince?: number;
  /** A run the router started: how long its routing took, the first stage of its first claim's profile. */
  routerMs?: number;
  jobId?: string;
  owned?: () => Promise<boolean>;
  failed?: (error: unknown) => void;
};

/** What the claim learned: the run, now `running`, and the wait it came back from, if any. */
export interface RunClaim {
  run: AgentRun;
  /** Claimed from `queued`: its first job. */
  fresh: boolean;
  /** It waited (on a person, a mission, its computer) and goes back to work with this job. */
  backFromWait: boolean;
  /** It asks a busy computer for room again: nothing says it works until a turn starts. */
  askingForRoom: boolean;
  /** The computer whose line it asks from: the run stays in that line until a turn is taken (`leaveLine`). */
  lineMachine: string | null;
  /** What it waited on, when it comes back from a wait for its computer, plan or budget. */
  waitedOn: string | undefined;
  /** And since when, and on which plan in words, for its catch-up (`catch-up.ts`). */
  waitedSince: number | undefined;
  waitedPlan: string | undefined;
  /** And the line it waited in (`usageWaitKey`), on which model. */
  waitedKey: string | undefined;
  waitedModel: string | null | undefined;
  /** When its wait's own timer was due: a claim before it was a wake (a turn through, a reading with room). */
  waitedUntil: string | undefined;
  /** When that wait began. */
  waitedAt: number | undefined;
}

/**
 * Takes the run for this job, or answers `null` when there is nothing for this job to do: the run is gone, ended,
 * taken by another job, still waiting, or behind others in a line (which this job then asks again later).
 */
export async function claimRun(deps: EngineDeps, runId: string, options: RunJobOptions): Promise<RunClaim | null> {
  const { db } = deps;
  // A job for one wait for the computer (back, grace, plan reset, room): only while the run still waits on it.
  // Another job may have resumed it already; running it again would run the run twice.
  let askingForRoom = false;
  /** The computer whose line it asks from: the run stays in that line until a turn is taken (`leaveLine`). */
  let lineMachine: string | null = null;
  if (options.wait) {
    const [row] = await db
      .select({
        status: agentRuns.status,
        background: agentRuns.background,
        waitId: sql<
          string | null
        >`coalesce(${runState}->'waitingForBrain'->>'waitId', ${runState}->'outage'->>'waitId')`,
        code: sql<string | null>`${runState}->'waitingForBrain'->>'code'`,
        people: sql<boolean | null>`(${runState}->>'roomPeople')::boolean`,
        spilled: sql<boolean>`${runState} ? 'spill'`,
        roomSince: sql<string | null>`${runState}->>'roomWaitSince'`,
        spillLooked: sql<string | null>`${runState}->>'spillLookedAt'`,
        source: sql<string | null>`${runState}->'waitingForBrain'->>'source'`,
        // Read by a usage wait alone, and the one read here that opens the transcript.
        cut: sql<string | null>`case when ${runState}->'waitingForBrain'->>'code' in (${sql.join(
          [...USAGE_WAIT_CODES].map((c) => sql`${c}`),
          sql`, `,
        )}) then ${agentRuns.transcript}->'interruptedTurn'->>'cause' end`,
        orgId: agentRuns.orgId,
        machineId: agentRuns.waitingMachineId,
        agentId: agentRuns.agentId,
        channelId: agentRuns.channelId,
        threadRootId: agentRuns.threadRootId,
        triggerMessageId: agentRuns.triggerMessageId,
        replyInThread: agentRuns.replyInThread,
        workId: agentRuns.workId,
        since: sql<
          string | null
        >`coalesce(${runState}->'waitingForBrain'->>'since', ${runState}->'usageWait'->>'since')`,
        busyRetries: sql<number | null>`(${runState}->'catchUpTriage'->>'busyRetries')::int`,
        keyLine: sql<string | null>`${runState}->'outage'->>'line'`,
        outageWait: sql<string | null>`${runState}->'outage'->>'waitId'`,
      })
      .from(agentRuns)
      .where(eq(agentRuns.id, runId));
    if (row?.status !== "waiting_input" || row.waitId !== options.wait) return null;
    // Only the head of its key's line tries the provider again; the others look later, without claiming. A wake for
    // another wait (its budget, once back from the park) isn't this line's to hold.
    if (row.keyLine && row.outageWait === options.wait) {
      const behind = await keyLineGate(db, { id: runId, orgId: row.orgId }, row.keyLine);
      if (behind) {
        await enqueue(db, {
          orgId: row.orgId,
          kind: "agent_run.execute",
          payload: { runId, wait: options.wait },
          dedupeKey: `agent_run.execute:${runId}:key-line:${options.wait}:${behind.retryAt}`,
          runAt: new Date(behind.retryAt),
          maxAttempts: 4,
        });
        return null;
      }
    }
    // A catch-up about to be checked while another agent still answers in its conversation: it waits for that answer
    // (60 s at a time, `BUSY_RETRIES` times), so the check reads it whole instead of half of it. Its place holds.
    const busyTries = row.busyRetries ?? 0;
    if (
      (row.code === "plan_limit" || row.code === "budget") &&
      !row.background &&
      !row.workId &&
      !row.cut &&
      deps.context?.judge &&
      deps.context.judge.name !== "llm" &&
      Date.now() - Number(row.since ?? Date.now()) >= CATCH_UP_AFTER_MS &&
      busyTries < BUSY_RETRIES &&
      (await otherAgentAnswering(db, row).catch(() => false))
    ) {
      await db
        .update(agentRuns)
        .set({
          transcript: sql`jsonb_set(${agentRuns.transcript}, '{catchUpTriage}', coalesce(${runState}->'catchUpTriage', '{"calls":0}'::jsonb)
            || jsonb_build_object('busyRetries', ${busyTries + 1}::int, 'outcome', 'skipped_busy', 'at', ${Date.now()}::bigint))`,
        })
        .where(and(eq(agentRuns.id, runId), eq(agentRuns.status, "waiting_input")));
      await enqueue(db, {
        orgId: row.orgId,
        kind: "agent_run.execute",
        payload: { runId, wait: options.wait },
        dedupeKey: `agent_run.execute:${runId}:busy:${options.wait}:${busyTries + 1}`,
        runAt: new Date(Date.now() + BUSY_RETRY_MS),
        maxAttempts: 4,
      });
      return null;
    }
    // A routine's slot that waited on usage for more than 12 hours doesn't run late: it is missed. One the plan
    // cut mid-work finishes what it started (only the next slot replaces it).
    if (row.background && USAGE_WAIT_CODES.has(row.code ?? "") && row.cut !== "plan_limit") {
      const late = row.code === "budget" || row.source === "budget" ? "waiting_budget_late" : "waiting_plan_late";
      if (await missStaleRoutineRun({ db, pubsub: deps.pubsub }, runId, new Date(), late)) return null;
    }
    // Asking a busy computer again: nothing says it works until a turn starts (`leaveLine`), or the conversation would
    // flash "thinking" every few seconds while it waits.
    askingForRoom = row.code === "busy";
    lineMachine = askingForRoom ? row.machineId : null;
    // Only the head of the computer's line asks it (`computer-queue.ts`); the others look again later, without
    // claiming.
    if (askingForRoom && row.machineId) {
      const head = await roomHead(db, row.machineId);
      // A turn behind others looks for another computer itself (spill-over) when one may take it: a person's at once,
      // any other once it waited `SPILL_AFTER_MS`, and then once per `SPILL_AFTER_MS` (`spillLookedAt`): most can't
      // move or find no computer, and each look claims the run.
      const spill =
        (row.people === true ||
          (Date.now() - Number(row.roomSince ?? Date.now()) >= SPILL_AFTER_MS &&
            Date.now() - Number(row.spillLooked ?? 0) >= SPILL_AFTER_MS)) &&
        !row.spilled &&
        (await spillMayHelp(db, row.orgId, row.machineId).catch(() => false));
      if (head && head.id !== runId && !spill) {
        const at = Date.now() + COMPUTER_BUSY_RETRY_MS;
        await enqueue(db, {
          orgId: row.orgId,
          kind: "agent_run.execute",
          payload: { runId, wait: options.wait },
          // Per time slot: a computer back and a person's message add looks of their own, which merge here.
          dedupeKey: `agent_run.execute:${runId}:room:${options.wait}:${Math.floor(at / COMPUTER_BUSY_RETRY_MS)}`,
          runAt: new Date(at),
          maxAttempts: 4,
        });
        return null;
      }
    }
  }
  // Claim first (the common case is a queued run): one statement.
  let run: AgentRun;
  let fresh = false;
  /** It waited (on a person, a mission, its computer) and goes back to work with this job. */
  let backFromWait = false;
  /** What it waited on, when it comes back from a wait for its computer, plan or budget. */
  let waitedOn: string | undefined;
  /** And since when, and on which plan in words, for its catch-up (`catch-up.ts`). */
  let waitedSince: number | undefined;
  let waitedPlan: string | undefined;
  /** And the line it waited in (`usageWaitKey`), on which model. */
  let waitedKey: string | undefined;
  let waitedModel: string | null | undefined;
  /** When its wait's own timer was due: a claim before it was a wake (a turn through, a reading with room). */
  let waitedUntil: string | undefined;
  /** When that wait began. */
  let waitedAt: number | undefined;
  const started = await transitionRun(db, runId, "queued", "running");
  if (started) {
    run = started;
    fresh = true;
  } else {
    const [loaded] = await db.select().from(agentRuns).where(eq(agentRuns.id, runId));
    // Erased since its job was queued (its channel deleted, its workspace reset): nothing left to run.
    if (!loaded) return null;
    run = loaded;
    if (isTerminal(run.status) || run.status === "queued") return null;
    if (run.status === "running") {
      // Another job runs it right now (a second resume of the same pause): one run never thinks twice at once.
      if (await runJobElsewhere(db, run.id, options.jobId)) return null;
      // Picked up again (handed back at a shutdown, or recovered) with its old beat: a fresh one first, so a
      // recovery sweep can't take it from this worker. A sweep that took it first ended this job.
      await db
        .update(agentRuns)
        .set({ heartbeatAt: new Date() })
        .where(and(eq(agentRuns.id, run.id), eq(agentRuns.status, "running")));
      if (options.owned && !(await options.owned())) return null;
      // Its machine kept: the worker died asking from the line. This job asks again, or the run would read as waiting
      // all through the turn it gets.
      lineMachine = run.waitingMachineId;
      askingForRoom = lineMachine !== null;
    }
    if (run.status === "waiting_approval" || run.status === "waiting_input") {
      const stored = run.transcript as unknown as Transcript | null;
      // Resumes when the last decision or answer comes in.
      if (await pauseOpen(db, run.id, stored)) {
        // One answer of several: the work's line goes on to what it still asks.
        await pauseWorkTimer({ db, pubsub: deps.pubsub }, run).catch(() => {});
        return null;
      }
      // Decided while the computer turn that asked still runs: its job resumes the run when that turn ends
      // (`suspendedByBridge`), so the brain's session never takes two turns at once.
      if (stored?.pending?.calls.some((c) => c.inTurn) && (await runJobElsewhere(db, run.id, options.jobId)))
        return null;
      // Its approved actions go in the order they were asked on their card: behind another run's request still
      // waiting or not done yet, it keeps waiting, and that request settling wakes it (`approval-order.ts`).
      if (await heldBehind(db, run.id)) return null;
      const resumed = await transitionRun(
        db,
        run.id,
        run.status,
        "running",
        lineMachine ? { waitingMachineId: lineMachine } : {},
      );
      if (!resumed) return null;
      run = resumed;
      backFromWait = true;
      waitedOn = stored?.waitingForBrain?.code;
      waitedSince = stored?.usageWait?.since;
      waitedPlan = stored?.waitingForBrain?.plan;
      waitedKey = stored?.waitingForBrain?.waitKey;
      waitedModel = stored?.waitingForBrain?.model;
      waitedUntil = stored?.waitingForBrain?.until;
      waitedAt = stored?.waitingForBrain?.at;
      // This job runs the run from now on, not its wait: handed back at a shutdown or retried, it goes on with the
      // run instead of finding it no longer waiting and doing nothing.
      if (options.wait && options.jobId) {
        await db
          .update(outbox)
          .set({ payload: sql`${outbox.payload} - 'wait'` })
          .where(eq(outbox.id, options.jobId));
      }
    }
  }
  return {
    run,
    fresh,
    backFromWait,
    askingForRoom,
    lineMachine,
    waitedOn,
    waitedSince,
    waitedPlan,
    waitedKey,
    waitedModel,
    waitedUntil,
    waitedAt,
  };
}

/**
 * Whether a paused run still waits on something: an approval, a question, a secret (until activation queued
 * its resume job), or a mission's own wait without its answer.
 */
export async function pauseOpen(db: Executor, runId: string, t: Pick<Transcript, "pending"> | null): Promise<boolean> {
  if (t?.pending?.calls.some((c) => c.waitId && !c.result)) return true;
  const [stillPending, stillOpen, stillSecret] = await Promise.all([
    db
      .select({ id: approvals.id })
      .from(approvals)
      .where(and(eq(approvals.runId, runId), eq(approvals.status, "pending")))
      .limit(1),
    db
      .select({ id: agentQuestions.id })
      .from(agentQuestions)
      .where(and(eq(agentQuestions.runId, runId), eq(agentQuestions.status, "open")))
      .limit(1),
    db
      .select({ id: secretRequests.id })
      .from(secretRequests)
      .leftJoin(
        schema.outbox,
        eq(
          schema.outbox.dedupeKey,
          sql<string>`concat('agent_run.execute:', ${secretRequests.runId}, ':secret:', ${secretRequests.id})`,
        ),
      )
      .where(
        and(
          eq(secretRequests.runId, runId),
          or(
            eq(secretRequests.status, "pending"),
            // Delivery is committed before activation. Another wake-up must not tell the agent it has a
            // secret until activation inserted the corresponding resume job.
            and(eq(secretRequests.status, "delivered"), isNull(secretRequests.removedAt), isNull(schema.outbox.id)),
          ),
        ),
      )
      .limit(1),
  ]);
  return stillPending.length > 0 || stillOpen.length > 0 || stillSecret.length > 0;
}

/**
 * Another `agent_run.execute` job holds this run now (claimed, its lease live). Only a job can tell: a caller
 * without one (`jobId`) never defers.
 */
async function runJobElsewhere(db: Executor, runId: string, jobId: string | undefined): Promise<boolean> {
  if (!jobId) return false;
  const [other] = await db
    .select({ id: outbox.id })
    .from(outbox)
    .where(
      and(
        eq(outbox.kind, "agent_run.execute"),
        sql`${outbox.payload}->>'runId' = ${runId}`,
        eq(outbox.status, "processing"),
        sql`${outbox.lockedUntil} > now()`,
        ne(outbox.id, jobId),
      ),
    )
    .limit(1);
  return Boolean(other);
}
