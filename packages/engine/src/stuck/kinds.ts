/**
 * What counts as repetition, in steps (one model call and the tool calls it made):
 * - `sameCall`: one identical retry is normal (a flaky call, a page not ready yet); a third identical call means
 *   nothing changed between attempts. Polls and paging with a cursor kept elsewhere repeat too: the judge tells.
 * - `sameError`: two tries at fixing an error are normal; the third time the same error comes back (whatever the
 *   call), the changes aren't reaching its cause.
 * - `failing`: errors that echo what was tried ("no such file 'src/a.ts'", "nothing matches 'button b'") never
 *   match each other: four steps in a row where every call failed are variations that end the same way.
 * - `nothingNew`: going back to a page or a list is normal, and a short cycle (A, B, A, B) needs a few rounds to
 *   show: five steps in a row that only repeated earlier calls and got the same back catch a two-step cycle at its
 *   7th step. A new call with the same answer ("Sent." to someone else, the next page of numbers) is new.
 * - `window`: the steps remembered (and the ones the judge reads), enough to see a three-step cycle come round twice.
 * - `verdict`: stuck when the judge gives it this much, as the other judgments that act (a stop, a promise).
 */
export const STUCK = { sameCall: 3, sameError: 3, failing: 4, nothingNew: 5, window: 8, verdict: 0.6 } as const;

export type StuckSign = "same_call" | "same_error" | "failing" | "nothing_new";

/** One step as remembered: fingerprints to compare, and what the judge reads. */
export interface StepPrint {
  /** The run's model calls after this step. */
  turn: number;
  /** The calls: tools and inputs. */
  call: string;
  /** Each call with what it returned, normalized. */
  outcomes: string[];
  /** What its failed calls returned, normalized, when any failed. */
  error?: string;
  /** Every call was made before in a remembered step, and got the same back. */
  stale: boolean;
  /** Each call's tool, input and the start of what came back. */
  said: { tool: string; input: string; result: string; failed?: true }[];
}

/** A run's stuck detection (`Transcript.stuck`). */
export interface StuckState {
  steps: StepPrint[];
  /** Only steps after this turn count as evidence: a verdict needs new evidence for the next one. */
  since: number;
  /** It was found stuck once and read `STUCK_NOTE`. */
  noted?: boolean;
  /** Found stuck again: the run ends at this many model calls, saying where it stands. */
  endAt?: number;
}

/** What a run found stuck reads once. */
export const STUCK_NOTE =
  "Your last steps repeat without getting you closer to done. Try a different approach. If something blocks you, stop and say plainly what it is.";

/** What a conversation run found stuck again reads: the run ends with its answer, and Continuar under it. */
export const STUCK_END_REPLY_NOTE =
  "You are still going in circles, so this run stops here. Stop starting new work and reply with what you did, what you tried and what is left, so the person can let you pick up from there.";

/** What a routine's run found stuck again reads: it hands off what it has, as near its limit of steps. */
export const STUCK_END_NOTE =
  "You are still going in circles, so this run stops here. If the people need to know what you found or what blocks you, call hand_off now with it. Then end with your record (a short summary of what you tried).";
