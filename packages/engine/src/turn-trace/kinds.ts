import type { BrainTurnTimings } from "@cyryx-orbit/adapters";

/**
 * A brain turn seen from the server, whatever the brain (the model's API included), stored with its claim's profile.
 * Every time is the server's, in ms from the turn's start, so it means the same for every brain and runner: where
 * the turn began in the claim and how long it ran, how it ended, the work before the model (`code`: the agent's
 * checkouts), the first event and the first text, the calls the brain ran itself, the runner's own account of the
 * turn (`runner`, with the CLI's evidence when it was slow or failed), and a computer brain's system text by block
 * (`agentSystemParts`).
 */
export interface TurnTrace {
  brain: string;
  /** The model asked for, when the turn named one. */
  model?: string;
  /** Since the claim started. */
  at: number;
  ms: number;
  /** `done`, or the failure's code (`thrown` when no brain gave one). */
  end: string;
  preTurnMs?: number;
  firstEventMs?: number;
  firstTextMs?: number;
  /** The calls the brain ran itself: their count, and the time of those it announced (`tool_started`). */
  tools?: { count: number; ms: number; maxMs: number };
  runner?: BrainTurnTimings;
  system?: Record<string, string>;
}

/** One of `SLOW_TURN_BUDGETS` a claim went past, and what the time went to. */
export interface SlowMark {
  stage: "context" | "pre_turn" | "init" | "first_byte" | "reply";
  ms: number;
  budgetMs: number;
  cause: string;
  /** Which turn, counted from 1. */
  turn?: number;
}
