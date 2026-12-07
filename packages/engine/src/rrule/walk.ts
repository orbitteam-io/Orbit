import { zonedTimeForward } from "../cron";
import { dateOf, localDate, localDay, mondayOf, monthLength, readDay } from "./days";
import { dayIndex, type ScheduleRule } from "./kinds";
import { monthDaysIn, monthDaysMemo } from "./month-days";

/** At most this many days are walked looking for occurrences. */
const MAX_DAYS = 366 * 12;

/** Whether `a - b` is a whole number of `every`s (a negative difference too). */
const onStep = (a: number, b: number, every: number) => (a - b) % every === 0;

/** Tells whether a day number is one of the rule's days, counting intervals from `startDay`. */
function dayMatcher(rule: ScheduleRule, startDay: number) {
  const start = dateOf(startDay);
  const interval = rule.interval ?? 1;
  const untilDay = rule.until ? readDay(rule.until) : null;
  // The weekdays are read on the first day inside the rule's range, so a rule that holds no day reads none.
  let weekdaysRead: { days: number[] | undefined } | null = null;
  const readWeekdays = () => {
    weekdaysRead ??= { days: rule.byWeekday?.map((spec) => dayIndex(spec.slice(-2))) };
    return weekdaysRead.days;
  };
  const monthDays = monthDaysMemo(rule, start.d);
  return (day: number): boolean => {
    if (day < startDay) return false;
    if (untilDay !== null && day > untilDay) return false;
    const plainWeekdays = readWeekdays();
    const { y, m, d, weekday } = dateOf(day);
    switch (rule.freq) {
      case "hourly":
      case "daily": {
        if (rule.freq === "daily" && !onStep(day, startDay, interval)) return false;
        if (plainWeekdays && !plainWeekdays.includes(weekday)) return false;
        return !rule.byMonthDay || monthDaysIn(rule.byMonthDay, monthLength(y, m)).includes(d);
      }
      case "weekly": {
        if (!onStep((mondayOf(day) - mondayOf(startDay)) / 7, 0, interval)) return false;
        return (plainWeekdays ?? [start.weekday]).includes(weekday);
      }
      case "monthly":
        if (!onStep(y * 12 + m, start.y * 12 + start.m, interval)) return false;
        return monthDays(y, m).includes(d);
      case "yearly":
        if (!onStep(y, start.y, interval)) return false;
        if (!(rule.byMonth ?? [start.m]).includes(m)) return false;
        return monthDays(y, m).includes(d);
    }
  };
}

/** Adds `at` to `out` unless the same instant is there already (two times inside one DST gap run once). */
function addOnce(out: Date[], at: Date | null) {
  if (at && !out.some((other) => other.getTime() === at.getTime())) out.push(at);
}

/** The instants of one of the rule's days, in order. */
function instantsOn(rule: ScheduleRule, day: number, startDay: number): Date[] {
  const { y, m, d } = dateOf(day);
  const times = (rule.times ?? ["09:00"]).map((time) => time.split(":").map(Number) as [number, number]);
  const out: Date[] = [];
  if (rule.freq === "hourly") {
    const [firstHour, minute] = times[0] as [number, number];
    const interval = rule.interval ?? 1;
    for (let hour = 0; hour < 24; hour++) {
      const index = (day - startDay) * 24 + hour - firstHour;
      if (index < 0 || index % interval !== 0) continue;
      // A slot DST skips moves forward, as every schedule does; one landing on the next slot merges with it.
      addOnce(out, zonedTimeForward(y, m, d, hour, minute, rule.timezone));
    }
    return out;
  }
  // A time DST skips runs at the first valid minute after it, the same day, as in cron.
  for (const [hour, minute] of times) addOnce(out, zonedTimeForward(y, m, d, hour, minute, rule.timezone));
  return out.sort((a, b) => a.getTime() - b.getTime());
}

/**
 * Every occurrence of the rule from the day before `from` (or from its start, with `count`, so the series
 * ends at the same place whatever the window) through `lastDay` at most, in order, stopping where a
 * `count` runs out.
 */
function* occurrencesFrom(rule: ScheduleRule, from: Date, lastDay: number): Generator<Date> {
  const startDay = readDay(rule.start ?? localDate(from, rule.timezone));
  const firstDay = rule.count ? startDay : Math.max(startDay, localDay(from, rule.timezone) - 1);
  const untilDay = rule.until ? readDay(rule.until) : Number.POSITIVE_INFINITY;
  const endDay = Math.min(lastDay, untilDay, firstDay + MAX_DAYS);
  const matches = dayMatcher(rule, startDay);
  let seen = 0;
  for (let day = firstDay; day <= endDay; day++) {
    if (!matches(day)) continue;
    for (const at of instantsOn(rule, day, startDay)) {
      seen++;
      if (rule.count && seen > rule.count) return;
      yield at;
    }
  }
}

/** Occurrences in [from, to), at most `limit`. With `count`, occurrences are counted from `start`. */
export function ruleOccurrences(rule: ScheduleRule, from: Date, to: Date, limit = 500): Date[] {
  const out: Date[] = [];
  for (const at of occurrencesFrom(rule, from, localDay(to, rule.timezone) + 1)) {
    if (at.getTime() >= to.getTime()) break;
    if (at.getTime() < from.getTime()) continue;
    out.push(at);
    if (out.length >= limit) break;
  }
  return out;
}

/** The first occurrence strictly after `after`, or null when the series ended. */
export function nextOccurrence(rule: ScheduleRule, after: Date): Date | null {
  for (const at of occurrencesFrom(rule, after, Number.POSITIVE_INFINITY)) {
    if (at.getTime() > after.getTime()) return at;
  }
  return null;
}
