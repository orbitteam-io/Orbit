import { dateOf, readDay } from "./days";
import { DAY_CODES, dayIndex, type ScheduleRule } from "./kinds";

/** [1,2,3,4,5,0] → "0,1-5": runs of three or more as ranges, as people write cron. */
function cronList(values: readonly number[]): string {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  const parts: string[] = [];
  let runStart = 0;
  for (let i = 1; i <= sorted.length; i++) {
    if (i < sorted.length && sorted[i] === (sorted[i - 1] as number) + 1) continue;
    const run = sorted.slice(runStart, i);
    parts.push(run.length >= 3 ? `${run[0]}-${run.at(-1)}` : run.join(","));
    runStart = i;
  }
  return parts.join(",");
}

/** A rule's times as [hour, minute] pairs. */
const clockOf = (rule: ScheduleRule) =>
  (rule.times ?? []).map((time) => time.split(":").map(Number) as [number, number]);

/** The cron of a rule when cron can say it (interval 1, plain days, no positions or limits); else null. */
export function ruleToCron(rule: ScheduleRule): string | null {
  if (rule.until || rule.count || rule.bySetPos !== undefined) return null;
  if ((rule.byWeekday ?? []).some((spec) => spec.length !== 2)) return null;
  if ((rule.byMonthDay ?? []).some((day) => day < 0)) return null;
  const interval = rule.interval ?? 1;
  const clock = clockOf(rule);
  const weekdays = rule.byWeekday ? cronList(rule.byWeekday.map(dayIndex)) : "*";
  if (rule.freq === "hourly") {
    if (24 % interval !== 0) return null;
    return `${clock[0]?.[1] ?? 0} ${interval === 1 ? "*" : `*/${interval}`} * * ${weekdays}`;
  }
  if (interval !== 1 || clock.length === 0) return null;
  const minutes = new Set(clock.map(([, minute]) => minute));
  if (minutes.size !== 1) return null;
  const minute = [...minutes][0];
  const hours = clock.map(([hour]) => hour).join(",");
  const startDate = rule.start ? { m: Number(rule.start.slice(5, 7)), d: Number(rule.start.slice(8, 10)) } : null;
  const daysOfMonth = () => (rule.byMonthDay ?? [startDate ? startDate.d : 1]).join(",");
  switch (rule.freq) {
    case "daily":
      return `${minute} ${hours} ${rule.byMonthDay ? rule.byMonthDay.join(",") : "*"} * ${weekdays}`;
    case "weekly": {
      let days = "*";
      if (rule.byWeekday) days = weekdays;
      else if (startDate) days = String(dateOf(readDay(rule.start as string)).weekday);
      return `${minute} ${hours} * * ${days}`;
    }
    case "monthly":
      return rule.byWeekday ? null : `${minute} ${hours} ${daysOfMonth()} * *`;
    case "yearly": {
      if (rule.byWeekday) return null;
      const months = (rule.byMonth ?? [startDate ? startDate.m : 1]).join(",");
      return `${minute} ${hours} ${daysOfMonth()} ${months} *`;
    }
  }
}

const LIST = /^\d+(,\d+)*$/;
const pad = (n: number) => String(n).padStart(2, "0");

/** A cron day-of-week field as day numbers (7 is Sunday too): null for `*`, undefined when it isn't simple. */
function cronWeekdays(field: string): number[] | null | undefined {
  if (field === "*") return null;
  const days: number[] = [];
  for (const part of field.split(",")) {
    const range = /^(\d)-(\d)$/.exec(part);
    if (range) {
      for (let day = Number(range[1]); day <= Number(range[2]); day++) days.push(day % 7);
    } else if (/^\d$/.test(part)) {
      days.push(Number(part) % 7);
    } else {
      return undefined;
    }
  }
  return days;
}

/** A simple cron (minute hour day month weekday, numbers/lists/steps) as a rule; null when it doesn't map. */
export function cronToRule(cron: string, timezone: string): ScheduleRule | null {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minuteField, hourField, dayField, monthField, weekdayField] = fields as [
    string,
    string,
    string,
    string,
    string,
  ];
  if (!/^\d+$/.test(minuteField)) return null;
  const minute = Number(minuteField);
  const weekdays = cronWeekdays(weekdayField);
  if (weekdays === undefined) return null;
  const byWeekday = weekdays
    ? [...new Set(weekdays)].sort((a, b) => a - b).map((day) => DAY_CODES[day] as string)
    : undefined;

  const step = /^\*\/(\d+)$/.exec(hourField);
  if (hourField === "*" || step) {
    if (dayField !== "*" || monthField !== "*") return null;
    const interval = step ? Number(step[1]) : 1;
    return { freq: "hourly", interval, times: [`00:${pad(minute)}`], timezone, byWeekday };
  }
  if (!LIST.test(hourField)) return null;
  const times = hourField.split(",").map((hour) => `${pad(Number(hour))}:${pad(minute)}`);
  const numbers = (field: string) => field.split(",").map(Number);
  if (monthField !== "*") {
    if (!LIST.test(monthField) || !LIST.test(dayField)) return null;
    return { freq: "yearly", byMonth: numbers(monthField), byMonthDay: numbers(dayField), times, timezone };
  }
  if (dayField !== "*") {
    if (!LIST.test(dayField) || byWeekday) return null;
    return { freq: "monthly", byMonthDay: numbers(dayField), times, timezone };
  }
  if (byWeekday) return { freq: "weekly", byWeekday, times, timezone };
  return { freq: "daily", times, timezone };
}
