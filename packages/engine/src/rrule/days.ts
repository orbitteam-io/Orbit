import { zonedParts } from "../cron";

/**
 * Calendar days as whole numbers (days since 1970-01-01, UTC), so stepping, comparing and counting days is
 * plain arithmetic whatever the zone.
 */
const DAY_MS = 86_400_000;

export const dayOf = (year: number, month: number, day: number) => Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);

/** The calendar date of a day number, with its day of the week (0 = Sunday). */
export function dateOf(day: number) {
  const at = new Date(day * DAY_MS);
  return { y: at.getUTCFullYear(), m: at.getUTCMonth() + 1, d: at.getUTCDate(), weekday: at.getUTCDay() };
}

/** How many days month `month` (1..12) of `year` has. */
export const monthLength = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** The day of the week (0 = Sunday) of a date. */
export const weekdayOf = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month - 1, day)).getUTCDay();

const two = (n: number) => String(n).padStart(2, "0");

/** A day number from "YYYY-MM-DD". */
export function readDay(text: string): number {
  const [year, month, day] = text.split("-").map(Number) as [number, number, number];
  return dayOf(year, month, day);
}

/** "YYYY-MM-DD" of a day number. */
export function writeDay(day: number): string {
  const { y, m, d } = dateOf(day);
  return `${y}-${two(m)}-${two(d)}`;
}

/** The local date ("YYYY-MM-DD") an instant falls on in `timezone`. */
export function localDate(instant: Date, timezone: string): string {
  const parts = zonedParts(instant, timezone);
  return `${parts.year}-${two(parts.month)}-${two(parts.day)}`;
}

/** The day number an instant falls on in `timezone`. */
export const localDay = (instant: Date, timezone: string) => readDay(localDate(instant, timezone));

/** The Monday on or before a day number. */
export const mondayOf = (day: number) => day - ((dateOf(day).weekday + 6) % 7);
