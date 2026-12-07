import type { ScheduleReader } from "../schedule-reader";
import { ahead, describeWhen, localMoment, type Moment } from "./moments";
import { refused } from "./refusals";

/** A single time for a reminder ("amanhã às 9h"); `code` is stable, `error` English. */
export type WhenParse =
  | { ok: true; at: Date; timezone: string; description: string }
  | { ok: false; error: string; code: string };

/** ISO 8601 date and time, seconds optional, an offset or Z optional. */
const ISO_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

/** The words read by a model go only this far. */
const READ_AT_MOST = 300;

/**
 * A single time in `timezone`: ISO 8601 as it is (exact with an offset or Z, the local clock without), else what the
 * reader answers ("amanhã às 9h", "in 2 hours", "vendredi à 15h"). It needs a time of day, and the past is refused.
 */
export async function parseWhen(
  reader: ScheduleReader | null | undefined,
  input: { orgId: string; text: string; timezone: string; now?: Date },
): Promise<WhenParse> {
  const now = input.now ?? new Date();
  const { timezone } = input;
  const text = input.text.trim();
  if (!text) return refused.whenRequired();
  const settle = (moment: Moment): WhenParse =>
    moment.ok ? { ok: true, at: moment.at, timezone, description: describeWhen(moment.at, timezone, now) } : moment;
  const iso = ISO_TIME.exec(text);
  if (iso) {
    const [, year, month, day, hour, minute, offset] = iso;
    if (!offset) return settle(localMoment(`${year}-${month}-${day}T${hour}:${minute}`, timezone, now));
    const at = new Date(text);
    if (Number.isNaN(at.getTime())) return refused.nonexistent();
    return settle(ahead(at, now));
  }
  const reading = reader
    ? await reader
        .readMoment({ orgId: input.orgId, text: text.slice(0, READ_AT_MOST), timezone, now })
        .catch(() => ({ error: "unreadable" as const }))
    : ({ error: "unreadable" } as const);
  if ("error" in reading) return reading.error === "time_missing" ? refused.timeMissing() : refused.whenUnreadable();
  return settle(localMoment(reading.localDateTime, timezone, now));
}
