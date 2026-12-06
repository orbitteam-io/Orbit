/**
 * How a run's failures read and wait: a brain's own failure (`BrainFailure`), which errors fail a run at once in words
 * a person can act on, which outages it waits out (`OUTAGE_PARK`) and the note it posts while it waits, worded by its
 * cause.
 */

import type { ProviderFailureCause } from "@cyryx-orbit/adapters";
import { ProviderError } from "@cyryx-orbit/providers";
import { BudgetExceededError, MissingCredentialError, NotFoundError, ValidationError } from "../errors";
import { bodyCode } from "../run-tools";
import { cliFailureOf, cliFailureText, providerFailureOf, providerFailureText } from "../runs";
import { cliErrorWords } from "../tool-detail";

/**
 * A brain's `error` event (or a plan `limit`), thrown inside the engine so it
 * takes the same path as a model failure: retryable ones retry the job,
 * others fail the run with `code` as the reason. The model brain throws the
 * gateway's own errors instead (classified below as before).
 */
export class BrainFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean,
    /** A plan limit's reset time, when the brain said it. */
    readonly resetsAt?: string,
    /** The computer dropped because our own server stopped: not one of its drops (`MAX_COMPUTER_DROPS`). */
    readonly serverStop = false,
    /** A plan limit: whether the turn used a tool before it was cut (undefined: unknown, counted as worked). */
    readonly worked?: boolean,
    /** Why the provider refused or failed it, as the computer said (runner protocol 50). */
    readonly provider: { cause?: ProviderFailureCause; httpStatus?: number } = {},
  ) {
    super(message);
    this.name = "BrainFailure";
  }
}

/** Errors that will not get better by retrying: the run fails right away with a readable reason. */
export const userFacing = (error: unknown): string | null => {
  if (error instanceof BrainFailure) return error.retryable ? null : error.code;
  if (error instanceof BudgetExceededError) return "budget_exceeded";
  // The message says what to do ("Add an API key…"); the UI shows it translated by its code (`runErrorDetail`).
  if (error instanceof MissingCredentialError) return error.message;
  if (error instanceof ValidationError || error instanceof NotFoundError) return error.message;
  if (error instanceof ProviderError && !error.retryable) return providerFailureText("provider_error", error);
  return null;
};

/**
 * The run's error when a provider's or a computer's failure outlasted every retry: a CLI's by who failed it
 * (`cliFailureText`), anything else in words safe to show (`account`: the turn's sign-in, whose plan names the provider).
 */
export const gaveUp = (error: ProviderError | BrainFailure, account?: { provider?: string }) =>
  error instanceof ProviderError
    ? providerFailureText("gave_up", error)
    : (cliFailureText(error, account, "gave_up") ?? `gave_up: ${cliErrorWords(error.message)}`);

/** A provider (or brain) failure that may pass by itself: the run waits it out (`OUTAGE_PARK`), anything else fails. */
export const retryableOutage = (error: unknown) =>
  (error instanceof ProviderError || error instanceof BrainFailure) && error.retryable;

/** The card's words when the person behind a run is at their monthly limit (`bodyCode` `person_limit`). */
export const PERSON_LIMIT_TEXT = "The person who asked reached their usage limit for this month.";

/** The note a run parked on a provider outage posts once; the apps word it by its cause (`outageNote`). */
export const PROVIDER_UNAVAILABLE_TEXT = "My AI provider isn't answering right now. I'll answer as soon as it's back.";
/** The note of a run its computer's shared Claude login refused (`brainUnavailable.code` `shared_login_off`). */
export const SHARED_LOGIN_WAIT_TEXT =
  "My computer can't run Claude's sign-in for all agents right now. I'll answer once it can. If it keeps failing, connect Claude again in AI accounts.";
/** That note once the provider answers again (`bodyCode` `provider_back`): it no longer says a wait is on. */
export const PROVIDER_BACK_TEXT = "My AI is back.";

/** Causes a run waits out. Any other that still came as retryable reads by the provider's own words. */
const OUTAGE_CAUSES: ReadonlySet<string> = new Set(["rate_limit", "down", "timeout", "unreachable", "ours"]);

/**
 * A computer brain's failure that is its computer's own, with no answer of its provider's in it: its runner refused the
 * turn (a sign-in it can't run yet after a restart or a move) or its CLI failed by itself.
 */
export const computersOwn = (error: unknown, account?: { provider?: string }) => {
  if (!(error instanceof BrainFailure)) return false;
  const cli = cliFailureOf(error, account);
  return cli ? "brain" in cli : !error.provider.cause;
};

/** `brain`: the turn's brain in words, for a refusal of its runner's (a CLI's own failure names its CLI). */
export const outageNote = (error: unknown, account: { provider?: string } | undefined, brain: string) => {
  // The computer failing on its own isn't its provider: the wait is said as its brain's, a CLI's with what it said.
  const cli = error instanceof BrainFailure ? cliFailureOf(error, account) : null;
  if (cli && "brain" in cli) {
    const detail = cli.words || cli.ended;
    return detail
      ? bodyCode("provider_wait_said", { provider: cli.brain, detail })
      : bodyCode("brain_unavailable", { brain: cli.brain });
  }
  if (computersOwn(error, account)) return bodyCode("brain_unavailable", { brain });
  const failure =
    error instanceof ProviderError
      ? providerFailureOf(error)
      : cli && "provider" in cli
        ? providerFailureOf(cli.provider)
        : null;
  if (!failure?.provider) return bodyCode("provider_unavailable");
  const { cause, provider, detail } = failure;
  return bodyCode(`provider_wait_${OUTAGE_CAUSES.has(cause) ? cause : "said"}`, { provider, detail });
};

/**
 * A provider outage's resume ladder (minutes, the last repeats), how long a run waits before failing, and how many
 * failed tries in a row park it (as many as each of its jobs' attempts, `maxAttempts: 4`).
 */
export const OUTAGE_PARK = { ladderMinutes: [2, 15, 30, 60], maxMs: 24 * 60 * 60_000, tries: 4 } as const;

/** The job that resumes a run parked on an outage, once per park (`parkOutage`). */
export const outageJobKey = (runId: string, waitId: string) => `agent_run.execute:${runId}:outage:${waitId}`;
