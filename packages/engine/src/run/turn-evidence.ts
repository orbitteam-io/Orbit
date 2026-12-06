/**
 * What the turn-end judge reads (ADR 0109), filled only when it runs: the run's general means (`turnMeans`, its
 * computer's own tools on a computer brain) and every call it tried (`triedCalls`). An `untried` nudge names them.
 */

import type { Database } from "@cyryx-orbit/db";
import { runAuthority } from "../authority";
import { repeatedCalls, triedCalls } from "../continuation";
import type { Transcript } from "../executor";
import { routineCreatorOf } from "../requester";
import type { AgentRun } from "../runs";
import { teammateMeans } from "../team";
import { reachesTeammates, turnMeans } from "../tools/directory";
import type { ToolContext } from "../tools/types";
import { isPersonalWorkspace } from "../workspace-mode";

/** A turn's evidence: empty until `gather` reads it, once, started beside the turn end's other reads. */
export function turnEvidence(
  db: Database,
  ctx: ToolContext,
  t: Transcript,
  now: {
    run: () => AgentRun;
    /** The names of the tools the run was granted and listed. */
    names: () => string[];
    /** It thinks on a computer of its own, whose shell and files it may be nudged toward. */
    ownComputer: () => boolean;
  },
) {
  const evidence = { means: [] as string[], tried: [] as string[] };
  let gathering: Promise<typeof evidence> | null = null;
  const read = async () => {
    const run = now.run();
    const names = new Set(now.names());
    // The web is ours on every brain (`web_search`, `web_fetch`, in `turnMeans`).
    const own = now.ownComputer() ? ["your computer's own tools: shell and files"] : [];
    // Whose teammates, from the run in memory: the Tool Gateway read its row already.
    const teammates = reachesTeammates(names)
      ? await runAuthority(db, { ...run, transcript: t as unknown as Record<string, unknown> })
          .then((a) => teammateMeans(ctx, a.personId ?? routineCreatorOf(a)))
          .catch(() => [])
      : [];
    evidence.means = [...turnMeans(names, teammates, await isPersonalWorkspace(db, run.orgId)), ...own];
    // No call executed in this run: no tool step to read.
    evidence.tried = t.executedCalls ? await triedCalls(db, run, t.harnessTried) : (t.harnessTried ?? []);
    return evidence;
  };
  /** Read once: started early beside the turn end's other reads (`prepare`), awaited by the judgment. */
  const gather = () => {
    gathering ??= read();
    return gathering;
  };
  return { evidence, gather };
}

/** The run's executed calls less those repeating one that already worked (`repeatedCalls`): what a nudge must grow. */
export async function workDoneIn(db: Database, run: Pick<AgentRun, "id" | "orgId">, t: Transcript): Promise<number> {
  return (t.executedCalls ?? 0) - (t.executedCalls ? await repeatedCalls(db, run).catch(() => 0) : 0);
}
