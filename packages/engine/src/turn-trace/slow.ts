import { cliReadyMs, SLOW_TURN_BUDGETS } from "@cyryx-orbit/adapters";
import type { StageTiming } from "../profile";
import type { SlowMark, TurnTrace } from "./kinds";

/** `model#2` is the stage `model` of turn 2. */
const withoutTurn = (stage: string) => stage.replace(/#\d+$/, "");

/** The longest of these, the first of equals. */
const longest = <T extends { ms: number }>(items: readonly T[]): T | undefined =>
  [...items].sort((x, y) => y.ms - x.ms)[0];

/** A context past its budget, named by its longest part (a slow tool listing by its slowest source). */
function contextMarks(stages: readonly StageTiming[], slowestSource: string | undefined): SlowMark[] {
  const budgetMs = SLOW_TURN_BUDGETS.contextMs;
  const marks: SlowMark[] = [];
  for (const stage of stages) {
    if (withoutTurn(stage.stage) !== "context" || stage.ms <= budgetMs) continue;
    const part = longest(stage.parts ?? [])?.stage;
    let cause = part ?? "context";
    if (part === "tools_granted" && slowestSource) cause = `${part}.${slowestSource}`;
    marks.push({ stage: "context", ms: Math.round(stage.ms), budgetMs, cause });
  }
  return marks;
}

/**
 * How long a turn waited for its first token once the CLI was up: the runner's own measure when it gave one, else
 * the first text (or event) the server saw after the work before the turn; for a turn that failed with neither, all
 * of it after that work.
 */
function firstByteMs(trace: TurnTrace): number | undefined {
  const runner = trace.runner;
  const before = trace.preTurnMs ?? 0;
  if (runner?.firstTokenMs !== undefined) return runner.firstTokenMs - cliReadyMs(runner);
  if (trace.firstTextMs !== undefined || trace.firstEventMs !== undefined) {
    return (trace.firstTextMs ?? trace.firstEventMs ?? 0) - before;
  }
  return trace.end === "done" ? undefined : trace.ms - before;
}

/** One turn's broken budgets: the work before it, the runner's own wait, a CLI's start, the first token. */
function turnMarks(trace: TurnTrace, turn: number): SlowMark[] {
  const budgets = SLOW_TURN_BUDGETS;
  const runner = trace.runner;
  const marks: SlowMark[] = [];
  if ((trace.preTurnMs ?? 0) > budgets.preTurnMs) {
    marks.push({ stage: "pre_turn", ms: trace.preTurnMs ?? 0, budgetMs: budgets.preTurnMs, cause: "checkouts", turn });
  }
  // `sentMs` is the runner waiting before its CLI had the turn: our time, never the API's.
  if (runner?.sentMs !== undefined && runner.sentMs > budgets.preTurnMs) {
    const cause = runner.warm ? "runner_wait" : "spawn";
    marks.push({ stage: "pre_turn", ms: runner.sentMs, budgetMs: budgets.preTurnMs, cause, turn });
  }
  if (runner?.initMs !== undefined && runner.initMs > budgets.initMs) {
    marks.push({ stage: "init", ms: runner.initMs, budgetMs: budgets.initMs, cause: runner.cold ?? "cold", turn });
  }
  const waited = firstByteMs(trace);
  if (waited !== undefined && waited > budgets.firstByteMs) {
    let cause = "wait";
    if (trace.end !== "done" && runner?.firstTokenMs === undefined) cause = trace.end;
    else if ((runner?.retries ?? 0) > 0) cause = "api_retry";
    marks.push({ stage: "first_byte", ms: Math.round(waited), budgetMs: budgets.firstByteMs, cause, turn });
  }
  return marks;
}

/**
 * The `SLOW_TURN_BUDGETS` a claim broke: its context; in each turn the work before it, a new CLI's start and the
 * first token after the CLI was ready; and, for a reply of a single turn with no calls, the whole claim.
 */
export function slowMarks(
  stages: readonly StageTiming[],
  turns: readonly TurnTrace[],
  slowSources: readonly { source: string; ms: number }[] = [],
): SlowMark[] {
  // Listing tools waits for the slowest of their sources, which names the cause (`tools_granted.connectors`).
  const marks = contextMarks(stages, longest(slowSources)?.source);
  turns.forEach((trace, index) => {
    marks.push(...turnMarks(trace, index + 1));
  });
  const total = stages.reduce((sum, stage) => sum + stage.ms, 0);
  const single = turns.length === 1 ? turns[0] : undefined;
  if (single?.end === "done" && !single.tools && total > SLOW_TURN_BUDGETS.replyMs) {
    const cause = withoutTurn(longest(stages)?.stage ?? "model");
    marks.push({ stage: "reply", ms: Math.round(total), budgetMs: SLOW_TURN_BUDGETS.replyMs, cause });
  }
  return marks;
}
