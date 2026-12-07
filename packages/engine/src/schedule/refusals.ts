import type { ErrorParams } from "../errors/refusals";

/** A schedule or a moment that can't be used: `code` is stable (apps and models say it in the person's language). */
export type Refusal = { ok: false; error: string; code: string; params?: ErrorParams };

const refusal = (code: string, error: string) => ({ ok: false as const, error, code });

const TRY_A_MOMENT = 'Couldn\'t tell when. Try something like "tomorrow at 9am", "Friday at 3pm" or "in 2 hours".';

/** The English is what an agent reads: a workspace without a model to read words can still send cron. */
export const UNREADABLE = refusal(
  "schedule.unreadable",
  'Couldn\'t read the schedule in words. Send it as a 5-field cron expression in the workspace\'s time zone instead: "0 9 * * 1-5" is weekdays at 9am, "0 1 * * *" every day at 1am.',
);

export const refused = {
  scheduleRequired: () => refusal("routine.schedule_required", "Say when the routine should run"),
  never: () => refusal("schedule.never", "This schedule never happens"),
  neverOrEnded: () => refusal("schedule.never", "This schedule never happens (or the series ended)"),
  notRecurring: () =>
    refusal(
      "schedule.not_recurring",
      'That is a single moment, not a schedule that repeats. Try "every Monday at 9am".',
    ),
  whenRequired: () => refusal("when.required", "Say when."),
  whenUnreadable: () => refusal("when.unreadable", TRY_A_MOMENT),
  timeMissing: () => refusal("when.time_missing", 'The time of day is missing (for example, "at 9am").'),
  nonexistent: () => refusal("when.nonexistent", "That time doesn't exist in this time zone."),
  past: () => refusal("when.past", "That time has already passed."),
};

/** What a thrown error says, as a refusal (`schedule.invalid` when it carries no code of its own). */
export function refusalOf(error: unknown): Refusal {
  const carried = error as { code?: string; params?: ErrorParams };
  const out: Refusal = {
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    code: carried.code ?? "schedule.invalid",
  };
  if (carried.params) out.params = carried.params;
  return out;
}
