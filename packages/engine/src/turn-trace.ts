/** A brain turn's trace (`turn-trace/recorder.ts`) and the budgets a claim broke (`turn-trace/slow.ts`). */
export type { SlowMark, TurnTrace } from "./turn-trace/kinds";
export { turnRecorder } from "./turn-trace/recorder";
export { slowMarks } from "./turn-trace/slow";
