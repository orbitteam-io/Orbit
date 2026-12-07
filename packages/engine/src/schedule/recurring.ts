import { isValidCron, nextCronTime } from "../cron";
import type { ErrorParams } from "../errors/refusals";
import {
  cronToRule,
  describeRule,
  nextOccurrence,
  normalizeRule,
  ruleToCron,
  type ScheduleRule,
  timezoneName,
} from "../rrule";
import type { ScheduleReader } from "../schedule-reader";
import { describeWhen, localMoment } from "./moments";
import { type Refusal, refusalOf, refused, UNREADABLE } from "./refusals";

/**
 * How a schedule people write ("toda segunda às 9h", in any language) becomes a rule: a `ScheduleReader` (a model with
 * structured output) reads the words, and this code checks its answer, turns local times into instants and refuses
 * the past and rules that never fire. A cron expression is taken as it is (syntax, not language).
 */
export type ScheduleParse =
  | {
      ok: true;
      /** Empty when only the rule can say it ("every 2 weeks"). */
      cron: string;
      description: string;
      timezone: string;
      /** The structured form; null for a cron no rule maps. */
      rule: ScheduleRule | null;
    }
  /** `error` is the English the apps fall back to. */
  | { ok: false; error: string; code: string; params?: ErrorParams };

/** A schedule read: a rule, a cron no rule holds, or a single moment. */
export type ScheduleReading =
  | { ok: true; type: "rule"; rule: ScheduleRule; cron: string | null; description: string; next: Date }
  | { ok: true; type: "cron"; cron: string; description: string; next: Date }
  | { ok: true; type: "once"; at: Date; description: string }
  | Refusal;

/** The words read by a model go only this far. */
const READ_AT_MOST = 300;

/** Five cron fields as typed, spacing evened; null when the text isn't one. */
function typedCron(text: string) {
  const cron = text.trim().replace(/\s+/g, " ");
  if (cron.split(" ").length !== 5) return null;
  return isValidCron(cron) ? cron : null;
}

/** A rule, checked (`normalizeRule`) and known to fire after `now`. */
function ruleReading(input: ScheduleRule, now: Date): ScheduleReading {
  let rule: ScheduleRule;
  try {
    rule = normalizeRule(input, now);
  } catch (error) {
    return refusalOf(error);
  }
  const next = nextOccurrence(rule, now);
  if (!next) return refused.neverOrEnded();
  return { ok: true, type: "rule", rule, cron: ruleToCron(rule), description: describeRule(rule), next };
}

/** A cron with its next time, or never. */
function cronReading(cron: string, description: string, timezone: string, now: Date): ScheduleReading {
  const next = nextCronTime(cron, timezone, now);
  if (!next) return refused.never();
  return { ok: true, type: "cron", cron, description, next };
}

/** A schedule in `timezone`: a typed cron as it is, else what the reader answers (a rule, or a single moment), checked. */
export async function readSchedule(
  reader: ScheduleReader | null | undefined,
  input: { orgId: string; phrase: string; timezone: string; now?: Date },
): Promise<ScheduleReading> {
  const now = input.now ?? new Date();
  const { timezone } = input;
  const phrase = input.phrase.trim();
  if (!phrase) return refused.scheduleRequired();
  const cron = typedCron(phrase);
  if (cron) {
    const rule = cronToRule(cron, timezone);
    if (rule) return ruleReading(rule, now);
    return cronReading(cron, `cron ${cron} (${timezoneName(timezone)})`, timezone, now);
  }
  if (!reader) return UNREADABLE;
  const reading = await reader
    .readRecurrence({ orgId: input.orgId, phrase: phrase.slice(0, READ_AT_MOST), timezone, now })
    .catch(() => null);
  if (!reading) return UNREADABLE;
  switch (reading.type) {
    case "minutes": {
      const description = reading.every === 1 ? "Every minute" : `Every ${reading.every} minutes`;
      return cronReading(`*/${reading.every} * * * *`, description, timezone, now);
    }
    case "once": {
      const moment = localMoment(reading.localDateTime, timezone, now);
      if (!moment.ok) return moment;
      return { ok: true, type: "once", at: moment.at, description: describeWhen(moment.at, timezone, now) };
    }
    default:
      return ruleReading({ ...reading.rule, timezone }, now);
  }
}

/** A schedule that repeats, as cron (where cron can say it) and rule; a single moment is refused. */
export async function parseSchedule(
  reader: ScheduleReader | null | undefined,
  input: { orgId: string; phrase: string; timezone: string; now?: Date },
): Promise<ScheduleParse> {
  const reading = await readSchedule(reader, input);
  if (!reading.ok) return reading;
  if (reading.type === "once") return refused.notRecurring();
  return {
    ok: true,
    cron: reading.cron ?? "",
    description: reading.description,
    timezone: input.timezone,
    rule: reading.type === "rule" ? reading.rule : null,
  };
}
