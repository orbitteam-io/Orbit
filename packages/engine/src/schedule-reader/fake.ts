import type { ScheduleRule } from "../rrule";
import type { MomentReading, RecurrenceReading, ScheduleReader } from "./kinds";

/** What the fake answers a phrase with: a rule (in the question's zone), every n minutes, a local moment, or an error. */
export type FakeScheduleAnswer =
  | { rule: Omit<ScheduleRule, "timezone"> & { timezone?: string } }
  | { everyMinutes: number }
  /** "YYYY-MM-DDTHH:mm" on the question's clock. */
  | { at: string }
  | { error: "unreadable" | "time_missing" };

export type FakeScheduleAnswers = Record<
  string,
  FakeScheduleAnswer | ((question: { timezone: string; now: Date }) => FakeScheduleAnswer)
>;

type Call = { method: "recurrence" | "moment"; text: string };

/**
 * For tests: answers looked up by phrase (trimmed, any case), anything else unreadable; it never calls a model. An
 * `at` answer serves `readMoment`, and `readRecurrence` as a single moment.
 */
export function createFakeScheduleReader(answers: FakeScheduleAnswers = {}): ScheduleReader & { calls: Call[] } {
  const key = (text: string) => text.trim().toLowerCase();
  const table = new Map(Object.entries(answers).map(([phrase, answer]) => [key(phrase), answer]));
  const calls: Call[] = [];
  const answerFor = (text: string, question: { timezone: string; now: Date }) => {
    const found = table.get(key(text));
    return typeof found === "function" ? found(question) : found;
  };
  return {
    name: "fake",
    calls,
    async readRecurrence(input): Promise<RecurrenceReading | null> {
      calls.push({ method: "recurrence", text: input.phrase });
      const answer = answerFor(input.phrase, input);
      if (!answer || "error" in answer) return null;
      if ("at" in answer) return { type: "once", localDateTime: answer.at };
      if ("everyMinutes" in answer) return { type: "minutes", every: answer.everyMinutes };
      return { type: "rule", rule: { ...answer.rule, timezone: input.timezone } };
    },
    async readMoment(input): Promise<MomentReading> {
      calls.push({ method: "moment", text: input.text });
      const answer = answerFor(input.text, input);
      if (!answer || "rule" in answer || "everyMinutes" in answer) return { error: "unreadable" };
      if ("error" in answer) return { error: answer.error };
      return { localDateTime: answer.at };
    },
  };
}
