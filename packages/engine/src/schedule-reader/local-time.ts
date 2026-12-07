import { zonedParts } from "../cron";

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const twoDigits = (n: number) => String(n).padStart(2, "0");

const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** An instant as "YYYY-MM-DDTHH:mm" on the clock of a zone. */
export function localDateTimeOf(instant: Date, timezone: string) {
  const at = zonedParts(instant, timezone);
  return `${at.year}-${twoDigits(at.month)}-${twoDigits(at.day)}T${twoDigits(at.hour)}:${twoDigits(at.minute)}`;
}

/** "YYYY-MM-DDTHH:mm" as numbers, each in its range (a day its month has); null for anything else. */
export function splitLocalDateTime(value: string) {
  const match = LOCAL_DATE_TIME.exec(value.trim());
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
  const monthLength = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const valid = month >= 1 && month <= 12 && day >= 1 && day <= monthLength && hour <= 23 && minute <= 59;
  return valid ? { year, month, day, hour, minute } : null;
}

/** "Now" as the model is told it: the date, weekday and time in the zone. */
export function nowIn(now: Date, timezone: string) {
  const at = zonedParts(now, timezone);
  return {
    date: `${at.year}-${twoDigits(at.month)}-${twoDigits(at.day)}`,
    weekday: WEEKDAY_NAMES[new Date(Date.UTC(at.year, at.month - 1, at.day)).getUTCDay()],
    time: `${twoDigits(at.hour)}:${twoDigits(at.minute)}`,
    timezone,
  };
}
