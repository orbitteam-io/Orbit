import { zonedParts, zonedTime } from "../cron";
import { timezoneName } from "../rrule";
import { splitLocalDateTime } from "../schedule-reader";
import { refused } from "./refusals";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type Day = { year: number; month: number; day: number };

const twoDigits = (n: number) => String(n).padStart(2, "0");

/** The calendar day after this one. */
function nextDay({ year, month, day }: Day): Day {
  const after = new Date(Date.UTC(year, month - 1, day + 1));
  return { year: after.getUTCFullYear(), month: after.getUTCMonth() + 1, day: after.getUTCDate() };
}

const sameDay = (a: Day, b: Day) => a.year === b.year && a.month === b.month && a.day === b.day;

/** "today", "tomorrow", or the weekday's name. */
function dayWord(day: Day, today: Day) {
  if (sameDay(today, day)) return "today";
  if (sameDay(nextDay(today), day)) return "tomorrow";
  return WEEKDAYS[new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay()] ?? "";
}

/** "tomorrow, Oct 16, at 09:00 (Brasília time)"; another day by its weekday ("Monday, Oct 19, …"), the year when not this one. */
export function describeWhen(at: Date, timezone: string, now = new Date()) {
  const when = zonedParts(at, timezone);
  const today = zonedParts(now, timezone);
  const year = when.year === today.year ? "" : `, ${when.year}`;
  const date = `${MONTHS[when.month - 1]} ${when.day}${year}`;
  const time = `${twoDigits(when.hour)}:${twoDigits(when.minute)}`;
  return `${dayWord(when, today)}, ${date}, at ${time} (${timezoneName(timezone)})`;
}

export type Moment = { ok: true; at: Date } | { ok: false; error: string; code: string };

/** An instant still ahead of `now`. */
export function ahead(at: Date, now: Date): Moment {
  return at.getTime() <= now.getTime() ? refused.past() : { ok: true, at };
}

/** A local "YYYY-MM-DDTHH:mm" in `timezone` as an instant: refused when unreadable, skipped by a clock change, or past. */
export function localMoment(local: string, timezone: string, now: Date): Moment {
  const parts = splitLocalDateTime(local);
  if (!parts) return refused.whenUnreadable();
  const at = zonedTime(parts.year, parts.month, parts.day, parts.hour, parts.minute, timezone);
  if (!at) return refused.nonexistent();
  return ahead(at, now);
}
