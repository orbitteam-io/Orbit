import { ValidationError } from "../errors";
import { localDate } from "./days";
import { DAY_SPEC, type Freq, positionsOf, type ScheduleRule } from "./kinds";

const FREQUENCIES = new Set<Freq>(["hourly", "daily", "weekly", "monthly", "yearly"]);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const LISTS = ["byWeekday", "byMonthDay", "byMonth", "bySetPos"] as const;

const wholeIn = (value: number, low: number, high: number) => Number.isInteger(value) && value >= low && value <= high;
/** A day of the month or a position: ±1..31, never 0. */
const signedDay = (value: number) => wholeIn(value, -31, 31) && value !== 0;

function knownZone(timezone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/** Whether every item passes, walked as a loop does: a list that came as text is checked letter by letter. */
function allOf<T>(items: Iterable<T>, test: (item: T) => unknown) {
  for (const item of items) if (!test(item)) return false;
  return true;
}

function checkWeekdays(rule: ScheduleRule) {
  const byMonth = rule.freq === "monthly" || rule.freq === "yearly";
  for (const spec of rule.byWeekday ?? []) {
    const match = DAY_SPEC.exec(spec);
    if (!match) throw new ValidationError(`Invalid weekday: ${spec}`, "schedule.invalid_weekday", { value: spec });
    if (match[1] && !byMonth) {
      throw new ValidationError(
        "Positions like 2nd Tuesday only work monthly or yearly",
        "schedule.position_needs_month",
      );
    }
  }
}

function checkDates(rule: ScheduleRule, now: Date) {
  rule.start = rule.start ? rule.start.slice(0, 10) : localDate(now, rule.timezone);
  if (!DATE.test(rule.start)) throw new ValidationError("Invalid start date", "schedule.invalid_start");
  if (rule.until === undefined) return;
  rule.until = (rule.until as string).slice(0, 10);
  if (!DATE.test(rule.until)) throw new ValidationError("Invalid end date", "schedule.invalid_until");
  if (rule.until < rule.start)
    throw new ValidationError("The end date is before the start", "schedule.until_before_start");
}

/** Checks a rule and fills the defaults (`interval`, `start` = today in its zone, `times`). */
export function normalizeRule(input: ScheduleRule, now = new Date()): ScheduleRule {
  const rule: ScheduleRule = { ...input };
  if (rule.until === null) delete rule.until;
  if (rule.count === null) delete rule.count;
  if (typeof rule.bySetPos === "number") rule.bySetPos = [rule.bySetPos];
  if (!FREQUENCIES.has(rule.freq)) throw new ValidationError("Unknown frequency", "schedule.unknown_freq");
  if (!knownZone(rule.timezone)) {
    throw new ValidationError("Unknown time zone", "schedule.unknown_timezone", { timezone: rule.timezone });
  }

  const interval = rule.interval ?? 1;
  if (!wholeIn(interval, 1, 1000)) throw new ValidationError("Invalid interval", "schedule.invalid_interval");
  rule.interval = interval;

  const times = rule.times ?? (rule.time ? [rule.time] : ["09:00"]);
  const timesOk = times.length > 0 && times.length <= 24 && times.every((time) => TIME.test(time));
  if (!timesOk) throw new ValidationError("Invalid time (use HH:MM)", "schedule.invalid_time");
  rule.times = [...new Set(times)].sort();
  delete rule.time;

  checkWeekdays(rule);
  if (!allOf(rule.byMonthDay ?? [], signedDay)) {
    throw new ValidationError("Invalid day of the month", "schedule.invalid_month_day");
  }
  if (!allOf(rule.byMonth ?? [], (month) => wholeIn(month, 1, 12))) {
    throw new ValidationError("Invalid month", "schedule.invalid_month");
  }
  if (!allOf(positionsOf(rule), signedDay)) throw new ValidationError("Invalid position", "schedule.invalid_position");

  checkDates(rule, now);
  if (rule.count !== undefined && !wholeIn(rule.count as number, 1, 10_000)) {
    throw new ValidationError("Invalid number of times", "schedule.invalid_count");
  }
  for (const key of LISTS) {
    const list = rule[key];
    if (list && (list as unknown[]).length === 0) delete rule[key];
  }
  return rule;
}
