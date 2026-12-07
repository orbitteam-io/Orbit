import { createHash } from "node:crypto";
import { type AppLocale, localeInfo } from "@cyryx-orbit/i18n/locale";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** "in 3 h", "in 2 days": how soon `at` comes, for the English the agents read. */
export function fromNow(at: Date, now = Date.now()): string {
  const minutes = Math.max(1, Math.round((at.getTime() - now) / MINUTE_MS));
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `in ${hours} h`;
  return `in ${Math.round(hours / 24)} days`;
}

const two = (n: number) => String(n).padStart(2, "0");

/** A moment as m:ss (h:mm:ss past an hour). */
export function clockOf(seconds: number): string {
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = two(whole % 60);
  return hours > 0 ? `${hours}:${two(minutes)}:${rest}` : `${minutes}:${rest}`;
}

/**
 * A moment as a person reads it in their time zone and language: the day ("November 6, 2026", "6 de novembro de
 * 2026") and the time with its zone ("3:42 PM GMT-3", "15:42 BRT").
 */
export function dayAndTime(at: Date, timeZone: string, locale: AppLocale) {
  const tag = localeInfo(locale).intl;
  const day = new Intl.DateTimeFormat(tag, { timeZone, dateStyle: "long" });
  const time = new Intl.DateTimeFormat(tag, { timeZone, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  return { day: day.format(at), time: time.format(at) };
}

/** A `YYYY-MM-DD` day from 2000 to 2999 as the ms of its start in UTC, or null when it isn't a real day. */
export function utcDayMs(day: string): number | null {
  if (!/^2\d{3}-\d\d-\d\d$/.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00Z`);
  // "2026-02-30" parses (as March 2): only a day that writes back the same is real.
  if (Number.isNaN(ms) || !new Date(ms).toISOString().startsWith(day)) return null;
  return ms;
}

/**
 * The next time from `now` at `id`'s own moment of the UTC day (from a hash of it), and that day's date: daily work
 * per workspace lands spread over the whole day, each at the same time every day, never all at once after a tick.
 */
export function dailySlot(id: string, now: Date): { at: Date; day: string } {
  const offset = createHash("sha256").update(id).digest().readUInt32BE(0) % DAY_MS;
  const today = now.getTime() - (now.getTime() % DAY_MS) + offset;
  const at = new Date(today < now.getTime() ? today + DAY_MS : today);
  return { at, day: at.toISOString().slice(0, 10) };
}

/** Whole seconds from an ISO time to `now`, never negative; null when there is no readable time. */
export function secondsBefore(now: Date, at: string | null | undefined): number | null {
  if (!at) return null;
  const then = Date.parse(at);
  if (!Number.isFinite(then)) return null;
  return Math.max(0, Math.round((now.getTime() - then) / 1000));
}
