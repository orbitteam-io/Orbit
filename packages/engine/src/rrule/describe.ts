import { dateOf, readDay, writeDay } from "./days";
import { DAY_SPEC, dayIndex, positionsOf, type ScheduleRule } from "./kinds";

/** English names of the zones people use most (the app shows its own, translated). */
const ZONE_NAMES = new Map<string, string>([
  ["America/Sao_Paulo", "Brasília time"],
  ["America/Manaus", "Amazonas time"],
  ["America/Fortaleza", "Fortaleza time"],
  ["America/Recife", "Recife time"],
  ["America/Belem", "Belém time"],
  ["America/Cuiaba", "Cuiabá time"],
  ["America/Rio_Branco", "Acre time"],
  ["America/Noronha", "Fernando de Noronha time"],
]);

/** "Brasília time", "UTC" or the IANA name. */
export const timezoneName = (tz: string) => (tz === "UTC" || tz === "Etc/UTC" ? "UTC" : (ZONE_NAMES.get(tz) ?? tz));

/** The same rule ending the day before `date` (for "this and the following"); null when nothing would be left. */
export function endRuleBefore(rule: ScheduleRule, date: string): ScheduleRule | null {
  const until = writeDay(readDay(date) - 1);
  if (rule.start && until < rule.start) return null;
  const { count: _count, ...rest } = rule;
  return { ...rest, until: rule.until && rule.until < until ? rule.until : until };
}

const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LONG_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WORKDAYS = ["MO", "TU", "WE", "TH", "FR"];

/** 1st, 2nd, 3rd, 11th…; -1 and -2 read "last" and "second to last". */
function ordinal(n: number): string {
  if (n === -1) return "last";
  if (n === -2) return "second to last";
  const teen = n === 11 || n === 12 || n === 13;
  const suffix = teen ? "th" : (({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th");
  return `${n}${suffix}`;
}

/** "a", "a and b", "a, b and c". */
function andList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** The days of a monthly or yearly rule in words: "on the 2nd Tuesday", "on the last business day", "on the 15th". */
function monthPhrase(rule: ScheduleRule, plainDays: string[], plain: boolean, workdays: boolean): string {
  const positions = () => positionsOf(rule);
  if (rule.byWeekday && !plain) {
    return rule.byWeekday
      .map((spec) => {
        const [, position, code] = DAY_SPEC.exec(spec) as unknown as [string, string, string];
        return `on the ${ordinal(Number(position))} ${LONG_DAYS[dayIndex(code)]}`;
      })
      .join(" and ");
  }
  if (workdays && rule.bySetPos !== undefined) {
    return positions()
      .map((position) => `on the ${ordinal(position)} business day`)
      .join(" and ");
  }
  if (plainDays.length && rule.bySetPos !== undefined) {
    const names = andList(plainDays.map((code) => LONG_DAYS[dayIndex(code)] as string));
    return positions()
      .map((position) => `on the ${ordinal(position)} ${names}`)
      .join(" and ");
  }
  if (rule.byMonthDay) {
    const days = rule.byMonthDay.map((day) => {
      if (day === -1) return "last day";
      return day < 0 ? `${ordinal(day)} day` : ordinal(day);
    });
    return `on the ${andList(days)}`;
  }
  return rule.start ? `on the ${ordinal(Number(rule.start.slice(8, 10)))}` : "";
}

/**
 * A rule in words, in English: "Every 2 weeks, Mon and Wed, at 09:00 (Brasília time), until 12/31".
 * For the model and as a fallback; the app writes its own sentence from the rule.
 */
export function describeRule(rule: ScheduleRule): string {
  const interval = rule.interval ?? 1;
  const specs = rule.byWeekday ?? [];
  const plain = specs.every((spec) => spec.length === 2);
  const plainDays = specs.filter((spec) => spec.length === 2);
  const workdays = plain && plainDays.length === 5 && WORKDAYS.every((code) => plainDays.includes(code));
  const shortDays = () => andList(plainDays.map((code) => SHORT_DAYS[dayIndex(code)] as string));
  const every = (unit: string) => (interval === 1 ? `Every ${unit}` : `Every ${interval} ${unit}s`);

  const parts: string[] = [];
  switch (rule.freq) {
    case "hourly":
      parts.push(every("hour"));
      if (plainDays.length) parts.push(workdays ? "on weekdays" : shortDays());
      break;
    case "daily":
      if (workdays && interval === 1) {
        parts.push("Weekdays");
        break;
      }
      parts.push(every("day"));
      if (plainDays.length) parts.push(shortDays());
      break;
    case "weekly":
      parts.push(every("week"));
      if (workdays) parts.push("on weekdays");
      else if (plainDays.length) parts.push(shortDays());
      else if (rule.start) parts.push(SHORT_DAYS[dateOf(readDay(rule.start)).weekday] as string);
      break;
    case "monthly":
      parts.push(every("month"), monthPhrase(rule, plainDays, plain, workdays));
      break;
    case "yearly": {
      parts.push(every("year"));
      const months = rule.byMonth ?? (rule.start ? [Number(rule.start.slice(5, 7))] : []);
      const ofMonths = months.length ? ` of ${andList(months.map((month) => MONTHS[month - 1] as string))}` : "";
      parts.push(`${monthPhrase(rule, plainDays, plain, workdays)}${ofMonths}`);
      break;
    }
  }

  const times = rule.times ?? (rule.time ? [rule.time] : []);
  if (rule.freq === "hourly") {
    const minute = times[0]?.slice(3) ?? "00";
    if (minute !== "00") parts.push(`at minute ${minute}`);
  } else if (times.length) {
    parts.push(`at ${andList(times)}`);
  }

  let text = `${parts.filter(Boolean).join(", ")} (${timezoneName(rule.timezone)})`;
  if (rule.until) {
    const [year, month, day] = rule.until.split("-");
    const thisYear = year === String(new Date().getUTCFullYear());
    text += `, until ${month}/${day}${thisYear ? "" : `/${year}`}`;
  }
  if (rule.count) text += `, ${rule.count} ${rule.count === 1 ? "time" : "times"}`;
  return text;
}
