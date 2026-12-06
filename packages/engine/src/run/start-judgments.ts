/**
 * A run's start judgments, asked of Gyro while its context is built and never in its way: the kind of a person's ask
 * (ADR 0254), Automático's model and effort, and the line the agent shows while it works (ADR 0084 §8–9). They share
 * one request (`JudgeGroup`); each one that is not asked or that fails is skipped there, so the others still answer.
 */

import type { PubSub } from "@cyryx-orbit/adapters";
import { type Database, queryTrace } from "@cyryx-orbit/db";
import { askRunStatus, soleStatusPick, startRunStatus, statusCandidates } from "../agent-status";
import { judgeAskKind, recordAskKind } from "../asks";
import { type AutoChoice, chooseAutoModel, fallbackChoice, inMission, keptAutoChoice } from "../auto-model";
import { sha256 } from "../crypto";
import type { Judge, JudgeGroup } from "../judge";
import { isRightHand, RIGHT_HAND_AUTO } from "../right-hand";
import type { PreviousRun } from "../tool-loading";
import type { ToolDefinition } from "../tools/types";

/** The run as the start judgments read it. */
type JudgedRun = {
  id: string;
  orgId: string;
  agentId: string;
  channelId: string;
  threadRootId: string;
  triggerMessageId: string;
  issueId: string | null;
  background: boolean;
};

/** The agent as the judge is told of it. */
type JudgedAgent = { id: string; name: string; role: string; instructions: string; builtin?: string | null };

/** What every start judgment shares: the latest messages where the run answers are read once, by whoever asks first. */
interface StartJudging {
  db: Database;
  judge: Judge;
  run: JudgedRun;
  agent: JudgedAgent;
  recent: () => Promise<string[]>;
  group?: JudgeGroup;
}

const toldOf = (agent: JudgedAgent) => ({ name: agent.name, role: agent.role, instructions: agent.instructions });

/** Reads what kind of ask a person's message is and keeps it on the message. Runs on its own: nothing waits on it. */
export function readAskKind(judging: StartJudging, message: { id: string; body: string }): void {
  const { db, judge, run, agent, group } = judging;
  void queryTrace
    .run({ count: 0 }, async () => {
      const read = await judgeAskKind(judge, {
        orgId: run.orgId,
        agentId: agent.id,
        runId: run.id,
        agent: toldOf(agent),
        message: message.body,
        recent: await judging.recent(),
        group,
      }).catch(() => {
        group?.skip("ask_kind");
        return null;
      });
      if (read) await recordAskKind(db, { orgId: run.orgId, messageId: message.id, ...read });
    })
    .catch(() => {});
}

/**
 * Automático: the tier and effort the judge picks for this run. Never fails and never blocks the run: no judge, or no
 * answer, is the medium fallback, and a choice made moments ago in this conversation is kept (`keptAutoChoice`).
 *
 * A routine's firing does the same work each time, so its choice is cached under the routine (`routineId`).
 */
export function askAutoChoice(
  judging: Omit<StartJudging, "judge"> & { judge?: Judge },
  ask: {
    message: string;
    routine: boolean;
    computer: boolean;
    tools: boolean;
    routineId?: unknown;
    previous: () => Promise<PreviousRun | null>;
  },
): Promise<AutoChoice> {
  const { db, judge, run, agent, group } = judging;
  if (!judge) return Promise.resolve(fallbackChoice("none"));
  const who = isRightHand(agent)
    ? { name: agent.name, role: RIGHT_HAND_AUTO.role, instructions: RIGHT_HAND_AUTO.instructions }
    : toldOf(agent);
  const { message, computer, tools } = ask;
  return Promise.all([judging.recent(), inMission(db, run).catch(() => false)])
    .then(([recent, mission]) =>
      chooseAutoModel(judge, {
        orgId: run.orgId,
        agentId: agent.id,
        runId: run.id,
        agent: who,
        message,
        recent,
        routine: ask.routine,
        mission,
        computer,
        tools,
        group,
        ...(typeof ask.routineId === "string"
          ? {
              cacheKey: `${run.orgId}:${agent.id}:${ask.routineId}:${sha256(JSON.stringify([who, message, mission, computer, tools]))}`,
            }
          : {}),
      }),
    )
    .catch(() => fallbackChoice("error"))
    .then(async (choice) => keptAutoChoice(choice, await ask.previous()));
}

/**
 * The line the agent shows while this run works: lines from facts everyone may see, one picked by Gyro, beside the
 * run. A routine's run shows its routine's line, and a run with a single line has nothing to pick, so neither asks.
 * Runs on its own: nothing waits on it, and its statements count apart from the run's.
 */
export function pickRunStatus(
  judging: Omit<StartJudging, "judge"> & { judge?: Judge; pubsub?: PubSub },
  granted: ToolDefinition[],
  message: string,
): void {
  const { db, judge, run, agent, group } = judging;
  void queryTrace
    .run({ count: 0 }, async () => {
      const lines = await statusCandidates(db, run, granted).catch((error: unknown) => {
        group?.skip("agent_status");
        throw error;
      });
      const routineLine = lines.some((c) => c.kind === "routine");
      const sole = routineLine ? null : soleStatusPick(lines);
      if (routineLine || sole) group?.skip("agent_status");
      const pick =
        sole ??
        (judge && !routineLine
          ? await askRunStatus(judge, {
              orgId: run.orgId,
              agentId: agent.id,
              runId: run.id,
              agent: toldOf(agent),
              message,
              recent: await judging.recent(),
              candidates: lines,
              group,
            }).catch(() => null)
          : null);
      await startRunStatus({ db, pubsub: judging.pubsub }, run, lines, pick);
    })
    .catch(() => {});
}
