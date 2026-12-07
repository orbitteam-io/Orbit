/** A cron expression read into the values each of its five fields allows. */
export interface CronSpec {
  minutes: Set<number>;
  hours: Set<number>;
  days: Set<number>;
  months: Set<number>;
  weekdays: Set<number>;
  dayRestricted: boolean;
  weekdayRestricted: boolean;
}

/** One comma-separated item: `*`, `n` or `a-b`, each with an optional `/step`. */
const ITEM = /^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/;

/** The values a field allows, between `low` and `high`. Throws on anything else. */
function readField(text: string, low: number, high: number): Set<number> {
  const values = new Set<number>();
  for (const item of text.split(",")) {
    const match = ITEM.exec(item.trim());
    if (!match) throw new Error(`invalid cron field "${item}"`);
    const [, head, end, every] = match;
    const step = every ? Number(every) : 1;
    let first = low;
    let last = high;
    if (head !== "*") {
      first = Number(head);
      // `5/15` runs from 5 to the field's end; a bare `5` is just 5.
      last = end ? Number(end) : every ? high : first;
    }
    if (first < low || last > high || first > last || step < 1) {
      throw new Error(`cron value out of range in "${item}"`);
    }
    for (let value = first; value <= last; value += step) values.add(value);
  }
  return values;
}

/** Reads a five-field cron. Throws on a wrong count of fields or a value out of range. */
export function parseCron(expression: string): CronSpec {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) throw new Error("cron needs 5 fields: minute hour day month weekday");
  const [minute = "", hour = "", day = "", month = "", weekday = ""] = fields;
  const weekdays = readField(weekday, 0, 7);
  // 7 is Sunday too.
  if (weekdays.delete(7)) weekdays.add(0);
  return {
    minutes: readField(minute, 0, 59),
    hours: readField(hour, 0, 23),
    days: readField(day, 1, 31),
    months: readField(month, 1, 12),
    weekdays,
    dayRestricted: day !== "*",
    weekdayRestricted: weekday !== "*",
  };
}

/** Whether `parseCron` takes the expression. */
export function isValidCron(expression: string): boolean {
  try {
    parseCron(expression);
    return true;
  } catch {
    return false;
  }
}
