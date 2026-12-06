/**
 * What a run's trigger says about the run's messages and who waits on them: the routine whose report woke it
 * (ADR 0053 §7), the routine run a background run belongs to, and whether anybody waits on its answer at all.
 */

import type { Executor } from "@cyryx-orbit/db";
import type { Agent } from "../agents";
import { consultedInBackground } from "../consultations";
import type { Message } from "../messages";
import { routineBriefOf } from "../routine-brief";
import type { AgentRun } from "../runs";

/** What a message posted by a run a routine's report woke carries (`meta.routine`, ADR 0053 §7). */
export interface RoutineReportTag {
  id: string;
  name: string;
  /** The routine run that reported (`routine_runs.id`). */
  runId: string;
  /** The `routine_handoff` notice it answers (the app folds it into the message). */
  noticeId: string;
}

/** The routine whose report this trigger is (a `routine_handoff` notice with its refs), or null. */
export function routineReportTagOf(trigger: Pick<Message, "id" | "meta"> | null | undefined): RoutineReportTag | null {
  if (!trigger) return null;
  const notice = trigger.meta.notice as { kind?: unknown; refs?: Record<string, unknown> } | undefined;
  if (notice?.kind !== "routine_handoff") return null;
  const refs = notice.refs ?? {};
  if (typeof refs.routineId !== "string" || typeof refs.routineRunId !== "string") return null;
  return {
    id: refs.routineId,
    name: typeof refs.routineName === "string" ? refs.routineName : "",
    runId: refs.routineRunId,
    noticeId: trigger.id,
  };
}

/** The routine run a background run's trigger belongs to: its brief's, else the legacy `meta.routine.runId`. */
export function routineRunIdOf(meta: Record<string, unknown> | null | undefined): string | null {
  const legacy = (meta?.routine as { runId?: unknown } | undefined)?.runId;
  return routineBriefOf(meta)?.routineRunId ?? (typeof legacy === "string" ? legacy : null);
}

/**
 * Nobody waits on this run, so Fast would spend the plan for no one (`brainSpeedFor`): a routine's or an issue's
 * work, or a Fast agent's answer to a colleague who handed it off in the background. The run a routine called
 * (`viaRoutine`) is the caller's to add.
 */
export async function nobodyWaitsOn(
  db: Executor,
  run: Pick<AgentRun, "id" | "orgId" | "issueId">,
  agent: Pick<Agent, "brainSpeed">,
  trigger: Pick<Message, "authorType" | "meta"> | null | undefined,
): Promise<boolean> {
  return (
    Boolean(trigger?.meta?.routine ?? trigger?.meta?.viaRoutine ?? trigger?.meta.issueId ?? run.issueId) ||
    (agent.brainSpeed === "fast" &&
      trigger?.authorType === "agent" &&
      (await consultedInBackground(db, run.orgId, run.id)))
  );
}
