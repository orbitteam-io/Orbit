import { type CronSpec, parseCron } from "./fields";
import { zonedParts, zonedTimeForward } from "./zones";

/** Days walked looking for a match: a little over four years. */
const MAX_DAYS = 1500;

const monthLength = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Whether a calendar day is one the spec runs on. Both day fields restricted: either one (as Vixie cron). */
function runsOn(spec: CronSpec, year: number, month: number, day: number): boolean {
  if (!spec.months.has(month) || day > monthLength(year, month)) return false;
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const byDate = spec.days.has(day);
  const byWeekday = spec.weekdays.has(weekday);
  return spec.dayRestricted && spec.weekdayRestricted ? byDate || byWeekday : byDate && byWeekday;
}

const ascending = (values: Set<number>) => [...values].sort((a, b) => a - b);

/** The next instant strictly after `after` that matches, in `timeZone` (searches up to ~4 years). */
export function nextCronTime(expression: string | CronSpec, timeZone: string, after: Date): Date | null {
  const spec = typeof expression === "string" ? parseCron(expression) : expression;
  const minutes = ascending(spec.minutes);
  const hours = ascending(spec.hours);
  let { year, month, day } = zonedParts(after, timeZone);
  for (let walked = 0; walked < MAX_DAYS; walked++) {
    if (runsOn(spec, year, month, day)) {
      for (const hour of hours) {
        for (const minute of minutes) {
          // Several slots inside a DST gap move to the same instant: "strictly after" runs it once.
          const at = zonedTimeForward(year, month, day, hour, minute, timeZone);
          if (at && at.getTime() > after.getTime()) return at;
        }
      }
    }
    day++;
    if (day > monthLength(year, month)) {
      day = 1;
      month = month === 12 ? 1 : month + 1;
      if (month === 1) year++;
    }
  }
  return null;
}
