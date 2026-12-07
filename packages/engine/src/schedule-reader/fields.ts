import type { Freq, ScheduleRule, Weekday } from "../rrule";
import type { MomentReading, RecurrenceReading } from "./kinds";
import { localDateTimeOf, splitLocalDateTime, twoDigits } from "./local-time";

export const WEEKDAY_CODES: Weekday[] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
export const FREQS: Freq[] = ["hourly", "daily", "weekly", "monthly", "yearly"];

/** The model's fields for a schedule (`RECURRENCE_SCHEMA`). */
export interface RecurrenceFields {
  kind: "recurring" | "once" | "unreadable";
  freq: Freq | "none";
  interval: number;
  every_minutes: number;
  weekdays: string[];
  weekday_position: number;
  month_days: number[];
  months: number[];
  set_position: number;
  times: { hour: number; minute: number }[];
  until: string;
  count: number;
  local_date_time: string;
}

/** The model's fields for a moment (`MOMENT_SCHEMA`). */
export interface MomentFields {
  status: "ok" | "time_missing" | "unreadable";
  in_minutes: number;
  local_date_time: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A whole number, else the fallback. */
const wholeOr = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isInteger(value) ? value : fallback;
/** The whole numbers of a list, each once; nothing for what isn't a list. */
const distinctWholes = (value: unknown) =>
  Array.isArray(value) ? [...new Set(value.filter((item): item is number => Number.isInteger(item)))] : [];
const within = (value: number, min: number, max: number) => value >= min && value <= max;

/** A single moment from the fields, when its local time reads. */
function onceFrom(fields: Partial<RecurrenceFields>): RecurrenceReading | null {
  const local = String(fields.local_date_time ?? "").trim();
  return splitLocalDateTime(local) ? { type: "once", localDateTime: local } : null;
}

/**
 * The model's schedule fields as a rule in `timezone`, or a single moment; null when they make neither. Ranges and
 * shapes are checked here, `normalizeRule` checks the rest, and the caller that the rule ever fires.
 */
export function recurrenceFromFields(fields: Partial<RecurrenceFields>, timezone: string): RecurrenceReading | null {
  if (fields.kind === "once") return onceFrom(fields);
  if (fields.kind !== "recurring") return null;
  const everyMinutes = wholeOr(fields.every_minutes, 0);
  if (everyMinutes !== 0) return within(everyMinutes, 1, 59) ? { type: "minutes", every: everyMinutes } : null;
  const freq = fields.freq as Freq;
  if (!FREQS.includes(freq)) return null;
  const interval = wholeOr(fields.interval, 1) || 1;
  if (!within(interval, 1, 1000)) return null;
  const weekdays = [
    ...new Set((fields.weekdays ?? []).filter((day): day is Weekday => WEEKDAY_CODES.includes(day as Weekday))),
  ];
  const position = wholeOr(fields.weekday_position, 0);
  const inMonth = freq === "monthly" || freq === "yearly";
  const positioned = position !== 0 && inMonth;
  if (positioned && !within(position, -5, 5)) return null;
  const monthDays = distinctWholes(fields.month_days);
  if (monthDays.some((day) => day === 0 || !within(day, -31, 31))) return null;
  const months = distinctWholes(fields.months);
  if (months.some((month) => !within(month, 1, 12))) return null;
  const setPosition = wholeOr(fields.set_position, 0);
  if (!within(setPosition, -31, 31)) return null;
  const times = (fields.times ?? []).map((time) => ({
    hour: wholeOr(time?.hour, -1),
    minute: wholeOr(time?.minute, -1),
  }));
  if (times.some((time) => !within(time.hour, 0, 23) || !within(time.minute, 0, 59))) return null;
  const until = String(fields.until ?? "").trim();
  if (until && !DAY.test(until)) return null;
  const count = wholeOr(fields.count, 0);
  if (count < 0) return null;

  const rule: ScheduleRule = { freq, interval, timezone };
  if (weekdays.length) rule.byWeekday = positioned ? weekdays.map((day) => `${position}${day}`) : weekdays;
  if (monthDays.length) rule.byMonthDay = monthDays;
  if (months.length && freq === "yearly") rule.byMonth = months;
  if (setPosition !== 0 && freq === "monthly") rule.bySetPos = [setPosition];
  // Hourly: only the minute counts.
  if (freq === "hourly") rule.times = [`00:${twoDigits(times[0]?.minute ?? 0)}`];
  else if (times.length)
    rule.times = [...new Set(times.map((time) => `${twoDigits(time.hour)}:${twoDigits(time.minute)}`))];
  if (until) rule.until = until;
  if (count > 0) rule.count = count;
  return { type: "rule", rule };
}

/** The model's moment fields as a local date and time in `timezone`, a relative one counted from `now`. */
export function momentFromFields(fields: Partial<MomentFields>, timezone: string, now: Date): MomentReading {
  if (fields.status === "time_missing") return { error: "time_missing" };
  if (fields.status !== "ok") return { error: "unreadable" };
  const inMinutes = wholeOr(fields.in_minutes, 0);
  if (inMinutes > 0) return { localDateTime: localDateTimeOf(new Date(now.getTime() + inMinutes * 60_000), timezone) };
  const local = String(fields.local_date_time ?? "").trim();
  return splitLocalDateTime(local) ? { localDateTime: local } : { error: "unreadable" };
}
