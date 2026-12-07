import type { BrainPhase } from "../brains/types";
import type { RunStatus } from "../runs";
import type { WorkView } from "../works";
import type { InThread, OfRun, RunEnding, RunFailure, WaitsAlone } from "./place";

/** Background work, such as a routine's run: it never lights the conversation's "working" line. */
type MaybeBackground = {
  background?: true;
};

/** A run moved to another state; `running` is what the apps show as the agent writing. */
export type AgentRunEvent = OfRun &
  WaitsAlone &
  RunFailure &
  MaybeBackground & {
    type: "agent.run";
    status: RunStatus;
  };

/**
 * An agent is about to answer (named, in a DM, picked by the router, or its run was claimed), so the apps show it
 * thinking at once. `runId` is null when this is said as the message posts, before its run exists.
 */
export type AgentThinkingEvent = InThread &
  MaybeBackground & {
    type: "agent.thinking";
    agentId: string;
    runId: string | null;
  };

/**
 * In a few words of the workspace's small model (`announceIntent`), what a run a person started is going to do: the
 * bar's line until the agent's own words arrive. Not stored.
 */
export type AgentIntentEvent = OfRun & {
  type: "agent.intent";
  text: string;
};

/**
 * A slow step before the model gets the turn (`phaseTeller`), which the bar names in place of "Pensando…" (`code`:
 * the agent's checkouts are being brought up to date); `phase` null when it's over. Not stored.
 */
export type AgentPhaseEvent = OfRun & {
  type: "agent.phase";
  phase: BrainPhase | null;
};

/** The agent began writing (its model call's first text). The words themselves come whole, in the message. */
export type AgentTypingEvent = OfRun & {
  type: "agent.typing";
};

/**
 * A long work changed (ADR 0121): it moved on, was updated, waits, is queued or ended; its anchor redraws from `work`.
 * `threadId` is where the anchor sits (the ask's thread, or null for the main timeline).
 */
export type AgentWorkEvent = InThread & {
  type: "agent.work";
  agentId: string;
  runId: string | null;
  work: WorkView;
};

/** The agent stopped: it is done, failed, or waits on an approval. */
export type AgentIdleEvent = OfRun &
  MaybeBackground & {
    type: "agent.idle";
  };

/** A run reached an end. `passed`: it answered nothing, said on every message it held, like `message.handled`. */
export type RunFinishedEvent = OfRun &
  WaitsAlone &
  RunFailure &
  MaybeBackground & {
    type: "run.finished";
    status: RunEnding;
    passed?: true;
  };

/** The run ended with nothing posted: nobody named it and it had nothing to add (`pass`). */
export type AgentPassedEvent = OfRun & {
  type: "agent.passed";
};

/**
 * "Continuar" was pressed under a reply that stopped (`messageId`): `newRunId` takes up the work where `runId` left
 * it (the reply's `meta.canceled.continuedRunId`, or `meta.stepLimit.continuedRunId` after a step limit), and every
 * app drops the button.
 */
export type RunContinuedEvent = OfRun & {
  type: "run.continued";
  newRunId: string;
  messageId: string;
};

/**
 * A person stopped the run (`POST …/runs/{id}/cancel`), or an agent did at their word (`byAgentId`, the right hand):
 * the apps drop "pensando…" now, and what it had written follows as a message.
 */
export type RunCanceledEvent = OfRun & {
  type: "run.canceled";
  byUserId: string;
  byAgentId?: string;
};

/**
 * A person's message joined the agent's work already under way here (one run per agent and conversation), to be read
 * at its next step. `now`: "Parar e mandar", so its model call is cut short to read it. `stop`: the message asked it
 * to stop and the run is being canceled, which a second event can say once the stop judge has read it. The rest says
 * what the run was waiting on when the message came.
 */
export type RunSteeredEvent = OfRun &
  WaitsAlone & {
    type: "agent.run.steered";
    messageId: string;
    now?: true;
    stop?: boolean;
  };

/** The run has read these messages sent while it worked, now part of its conversation: "Alya leu". */
export type RunReadEvent = OfRun & {
  type: "agent.run.read";
  messageIds: string[];
};

/**
 * Given to a computer brain in the middle of its turn (Claude Code takes it at its next tool boundary) but not read
 * yet: "Alya recebeu". `agent.run.read` comes once the turn says it read them.
 */
export type RunDeliveredEvent = OfRun & {
  type: "agent.run.delivered";
  messageIds: string[];
};

/**
 * Messages a run took and never read (it ended, failed, was stopped, or a deploy cut it) went to a run of their own,
 * `newRunId`: nothing sent to an agent is lost.
 */
export type RunRedispatchedEvent = OfRun & {
  type: "agent.run.redispatched";
  newRunId: string;
  messageIds: string[];
};

/**
 * A message that joined the agent's work isn't for it (the triage, `steerHandling` `elsewhere`): it saw it and won't
 * answer, and the router picks who does (`message.routed` comes next).
 */
export type RunReleasedEvent = OfRun & {
  type: "agent.run.released";
  messageId: string;
};

/**
 * A person's message reached a run that was waiting (help in the browser, another agent's answer, an approval), and
 * `outcome` says what came of it: `resolved`, it closed the wait ("pronto, loguei" ends the browser help as done);
 * `woke`, the run reads it now while the wait stays open, its result coming later as a notice; `held`, it waits on
 * the card's decision.
 */
export type RunWaitMessageEvent = OfRun & {
  type: "agent.run.wait_message";
  messageId: string;
  waitKind: string;
  outcome: "resolved" | "woke" | "held";
};

export type RunEvent =
  | AgentRunEvent
  | AgentThinkingEvent
  | AgentIntentEvent
  | AgentPhaseEvent
  | AgentTypingEvent
  | AgentWorkEvent
  | AgentIdleEvent
  | RunFinishedEvent
  | AgentPassedEvent
  | RunContinuedEvent
  | RunCanceledEvent
  | RunSteeredEvent
  | RunReadEvent
  | RunDeliveredEvent
  | RunRedispatchedEvent
  | RunReleasedEvent
  | RunWaitMessageEvent;
