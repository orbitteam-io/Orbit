/**
 * Reading when something should happen from words, in any language: the reader's shape (`schedule-reader/kinds.ts`),
 * the model's fields checked into rules and moments (`fields.ts`), the model behind it (`llm.ts`), a fake for tests
 * (`fake.ts`) and local clock times (`local-time.ts`).
 */
export { createFakeScheduleReader, type FakeScheduleAnswer, type FakeScheduleAnswers } from "./schedule-reader/fake";
export {
  type MomentFields,
  momentFromFields,
  type RecurrenceFields,
  recurrenceFromFields,
} from "./schedule-reader/fields";
export type { MomentReading, RecurrenceReading, ScheduleQuestion, ScheduleReader } from "./schedule-reader/kinds";
export { createLlmScheduleReader } from "./schedule-reader/llm";
export { localDateTimeOf, splitLocalDateTime } from "./schedule-reader/local-time";
