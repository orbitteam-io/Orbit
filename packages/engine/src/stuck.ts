/**
 * Runs that go in circles (ADR 0015 addendum). After each step of tool calls, the run's latest steps are checked
 * for repetition, structurally and cheaply (`noteStep`). Only then is the judge asked (Gyro, with the workspace's
 * small model as its fallback) whether the agent is stuck or making progress, in any language (`isStuck`); when
 * neither can answer, the repetition decides. Stuck once, the agent reads `STUCK_NOTE`; stuck again in the same
 * run, it ends where it stands. Model-brain runs only: a computer brain's own tool calls never reach the server.
 *
 * The pieces live in `./stuck/*`: the limits, shapes and notes (`kinds.ts`), remembering steps (`steps.ts`) and
 * the judge's verdict (`verdict.ts`).
 */
export {
  STUCK,
  STUCK_END_NOTE,
  STUCK_END_REPLY_NOTE,
  STUCK_NOTE,
  type StepPrint,
  type StuckSign,
  type StuckState,
} from "./stuck/kinds";
export { noteStep } from "./stuck/steps";
export { isStuck, STUCK_QUESTION } from "./stuck/verdict";
