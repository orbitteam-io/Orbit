/** Wall-clock times in IANA time zones, through `Intl` alone. */

const formats = new Map<string, Intl.DateTimeFormat>();

function formatIn(timeZone: string): Intl.DateTimeFormat {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formats.set(timeZone, format);
  }
  return format;
}

/** Wall-clock parts of an instant in a time zone. */
export function zonedParts(instant: Date, timeZone: string) {
  const parts: Record<string, string> = {};
  for (const { type, value } of formatIn(timeZone).formatToParts(instant)) parts[type] = value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** A zone's offset (ms) at an instant, to the minute: local wall time minus UTC. */
function offsetAt(instant: number, timeZone: string): number {
  const local = zonedParts(new Date(instant), timeZone);
  const wall = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  return wall - Math.floor(instant / MINUTE_MS) * MINUTE_MS;
}

/**
 * The instant of a local wall time in a time zone, or null when that time doesn't exist there (skipped by a
 * DST change). For a time that happens twice, the first one.
 */
export function zonedTime(y: number, mo: number, d: number, h: number, mi: number, timeZone: string): Date | null {
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  // The offsets a day before and a day after cover both sides of any change that day.
  const offsets = new Set([offsetAt(wall - DAY_MS, timeZone), offsetAt(wall + DAY_MS, timeZone)]);
  const candidates = [...offsets].map((offset) => wall - offset).sort((a, b) => a - b);
  for (const candidate of candidates) {
    const back = zonedParts(new Date(candidate), timeZone);
    const same = back.year === y && back.month === mo && back.day === d && back.hour === h && back.minute === mi;
    if (same) return new Date(candidate);
  }
  return null;
}

/** DST gaps are at most two hours. */
const LONGEST_GAP_MINUTES = 120;

/**
 * The instant of a local wall time, a time skipped by DST moved forward to the first valid minute after
 * it (the same day): the one semantics schedules use. Null only when nothing is left of that day.
 */
export function zonedTimeForward(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  timeZone: string,
): Date | null {
  const exact = zonedTime(y, mo, d, h, mi, timeZone);
  if (exact) return exact;
  for (let minute = h * 60 + mi + 1; minute <= h * 60 + mi + LONGEST_GAP_MINUTES; minute++) {
    if (minute >= 24 * 60) return null;
    const at = zonedTime(y, mo, d, Math.floor(minute / 60), minute % 60, timeZone);
    if (at) return at;
  }
  return null;
}
