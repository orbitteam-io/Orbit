import type { ScheduleRule } from "../rrule";

/** What every question carries: the workspace, the person's time zone and now. */
export interface ScheduleQuestion {
  orgId: string;
  timezone: string;
  now: Date;
}

/** A repeating rule, every n minutes (rules stop at hours), or a single moment ("amanhã às 9h" for a routine). */
export type RecurrenceReading =
  | { type: "rule"; rule: ScheduleRule }
  | { type: "minutes"; every: number }
  /** The local clock in the question's zone: "YYYY-MM-DDTHH:mm". */
  | { type: "once"; localDateTime: string };

export type MomentReading =
  /** The local clock in the question's zone: "YYYY-MM-DDTHH:mm". */
  { localDateTime: string } | { error: "unreadable" | "time_missing" };

/**
 * Reads when something should happen from what a person wrote, in any language. Nothing here understands words: a
 * model fills structured fields (frequency, weekdays, hours, a local date and time) and the callers check them, turn
 * local times into instants and refuse the past and rules that never fire (`schedule.ts`). Tests use
 * `createFakeScheduleReader`.
 */
export interface ScheduleReader {
  name: string;
  /** A schedule ("toda segunda às 9h", "every other Friday"); null when the words give none. */
  readRecurrence(input: ScheduleQuestion & { phrase: string }): Promise<RecurrenceReading | null>;
  /** A single moment ("amanhã às 9h", "in 2 hours", "vendredi à 15h"). */
  readMoment(input: ScheduleQuestion & { text: string }): Promise<MomentReading>;
}
