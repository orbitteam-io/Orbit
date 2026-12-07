import type { BrainTurnTimings } from "@cyryx-orbit/adapters";
import type { BrainEvent, BrainPhase } from "../brains/types";
import type { TurnTrace } from "./kinds";

/** Times what the brain ran itself, from its `tool_started` to the `tool_call` it executed. */
function toolClock(now: () => number) {
  const openedAt = new Map<string, number>();
  const totals = { count: 0, ms: 0, maxMs: 0 };
  return {
    totals,
    opened(id: string) {
      openedAt.set(id, now());
    },
    ran(id: string) {
      totals.count++;
      const from = openedAt.get(id);
      if (from === undefined) return;
      openedAt.delete(id);
      totals.ms += now() - from;
      totals.maxMs = Math.max(totals.maxMs, now() - from);
    },
  };
}

/** Adds up the stretches a phase was on before the turn (`phase(name)` opens one, `phase(null)` closes it). */
function phaseClock(now: () => number) {
  let openSince: number | null = null;
  let total = 0;
  return {
    phase(on: BrainPhase | null) {
      if (on) {
        openSince ??= now();
        return;
      }
      if (openSince === null) return;
      total += now() - openSince;
      openSince = null;
    },
    total: () => total,
  };
}

/** Follows one turn: each event as it passes (`event`), its phase before the turn (`phase`), and the trace (`finish`). */
export function turnRecorder(brain: string, claimStartedAt: number, now = () => Date.now()) {
  const startedAt = now();
  const before = phaseClock(now);
  const tools = toolClock(now);
  const first: { event?: number; text?: number } = {};
  let runner: BrainTurnTimings | undefined;

  const event = (event: BrainEvent) => {
    const sinceStart = now() - startedAt;
    if (event.type !== "error") first.event ??= sinceStart;
    switch (event.type) {
      case "text_delta":
        first.text ??= sinceStart;
        return;
      case "tool_started":
        tools.opened(event.id);
        return;
      case "tool_call":
        if (event.executed) tools.ran(event.id);
        return;
      case "done":
      case "error":
        if (event.timings) runner = event.timings;
        return;
    }
  };

  const finish = (end: string, also: { model?: string; system?: Record<string, string> } = {}): TurnTrace => {
    before.phase(null);
    const trace: TurnTrace = { brain } as TurnTrace;
    if (also.model) trace.model = also.model;
    trace.at = Math.max(0, startedAt - claimStartedAt);
    trace.ms = now() - startedAt;
    trace.end = end;
    if (before.total() > 0) trace.preTurnMs = before.total();
    if (first.event !== undefined) trace.firstEventMs = first.event;
    if (first.text !== undefined) trace.firstTextMs = first.text;
    if (tools.totals.count > 0) trace.tools = tools.totals;
    if (runner) trace.runner = runner;
    if (also.system) trace.system = also.system;
    return trace;
  };

  return { phase: before.phase, event, finish };
}
