/**
 * Recurrence rules (RRULE-like, as JSON) for routines and calendar events. They are read on local dates and
 * wall-clock times in the rule's own time zone, so "every Monday at 9am" stays at 9:00 across DST. They say
 * what cron can't: "every 2 weeks", "the last business day of the month".
 */
export type Weekday = "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU";
export type Freq = "hourly" | "daily" | "weekly" | "monthly" | "yearly";

export interface ScheduleRule {
  freq: Freq;
  /** Every n periods (default 1). */
  interval?: number;
  /** Days of the week; in monthly/yearly rules they may carry a position: "2TU" (2nd Tuesday), "-1FR" (last Friday). */
  byWeekday?: string[];
  /** Days of the month, 1..31; negative from the end (-1 = last day). */
  byMonthDay?: number[];
  /** Months, 1..12 (yearly). */
  byMonth?: number[];
  /** Picks among the days a month rule matched: 1 = first, -1 = last ("last business day"). One or several. */
  bySetPos?: number | number[];
  /** Wall-clock time(s), "HH:MM" (hourly: only the minutes count). */
  time?: string;
  times?: string[];
  /** IANA time zone the dates and times are in. */
  timezone: string;
  /** First day ("YYYY-MM-DD"): intervals count from here. */
  start?: string;
  /** Last day, inclusive ("YYYY-MM-DD"). */
  until?: string | null;
  /** At most this many occurrences, counted from `start`. */
  count?: number | null;
}

/** Day codes in `Date.getUTCDay()` order: index 0 is Sunday. */
export const DAY_CODES: readonly Weekday[] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** A weekday with an optional position: `2TU`, `-1FR`, `MO`. */
export const DAY_SPEC = /^([+-]?[1-5])?(MO|TU|WE|TH|FR|SA|SU)$/;

/** The positions a rule picks among a month's days, always as a list. */
export function positionsOf(rule: Pick<ScheduleRule, "bySetPos">): number[] {
  const { bySetPos } = rule;
  if (bySetPos === undefined) return [];
  return typeof bySetPos === "number" ? [bySetPos] : bySetPos;
}

/** The day of the week a code names (0 = Sunday), or -1. */
export const dayIndex = (code: string) => DAY_CODES.indexOf(code as Weekday);
