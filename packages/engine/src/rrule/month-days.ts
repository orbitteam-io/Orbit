import { monthLength, weekdayOf } from "./days";
import { DAY_SPEC, dayIndex, positionsOf, type ScheduleRule } from "./kinds";

/** A month-day list's days in a month of `length` days: negatives count from the end, ones outside it drop. */
export function monthDaysIn(list: readonly number[], length: number): number[] {
  return list.map((value) => (value > 0 ? value : length + 1 + value)).filter((day) => day >= 1 && day <= length);
}

/** The month's days each weekday spec names: every Tuesday for "TU", only the second for "2TU". */
function weekdaySpecDays(specs: readonly string[], year: number, month: number, length: number): number[] {
  const picked = new Set<number>();
  for (const spec of specs) {
    const [, position, code] = DAY_SPEC.exec(spec) as unknown as [string, string | undefined, string];
    const weekday = dayIndex(code);
    const matching: number[] = [];
    for (let day = 1; day <= length; day++) if (weekdayOf(year, month, day) === weekday) matching.push(day);
    if (!position) {
      for (const day of matching) picked.add(day);
      continue;
    }
    const n = Number(position);
    const day = matching[n > 0 ? n - 1 : matching.length + n];
    if (day) picked.add(day);
  }
  return [...picked];
}

const sortedUnique = (days: readonly number[]) => [...new Set(days)].sort((a, b) => a - b);

/** Days of month (year, month) a monthly or yearly rule picks, in order. `startDay` stands in when it names none. */
export function monthDays(rule: ScheduleRule, year: number, month: number, startDay: number): number[] {
  const length = monthLength(year, month);
  // Any list but a missing one is read, an empty text too (it fails as a list would).
  const byDate = rule.byMonthDay != null ? monthDaysIn(rule.byMonthDay, length) : null;
  const byWeekday = rule.byWeekday ? weekdaySpecDays(rule.byWeekday, year, month, length) : null;
  let days: number[];
  if (byDate && byWeekday) days = byDate.filter((day) => byWeekday.includes(day));
  else days = byDate ?? byWeekday ?? (startDay <= length ? [startDay] : []);
  days = sortedUnique(days);
  if (rule.bySetPos === undefined) return days;
  const chosen = positionsOf(rule)
    .map((position) => days[position > 0 ? position - 1 : days.length + position])
    .filter((day): day is number => day !== undefined);
  return sortedUnique(chosen);
}

/** `monthDays` kept per month for one walk over a rule's days. */
export function monthDaysMemo(rule: ScheduleRule, startDay: number) {
  const kept = new Map<string, number[]>();
  return (year: number, month: number) => {
    const key = `${year}-${month}`;
    let days = kept.get(key);
    if (!days) {
      days = monthDays(rule, year, month, startDay);
      kept.set(key, days);
    }
    return days;
  };
}
