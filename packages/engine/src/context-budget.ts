/**
 * A run's context budget. Before each model call the request's size is estimated here, with no network and for any
 * provider (`context-budget/estimate.ts`); when it wouldn't fit the model's window, old tool results give way to a
 * short placeholder until it does (`context-budget/removal.ts`). The latest turn's results, the system prompt and
 * everything people and the agent wrote stay as they are. The judge (Gyro) says which results the agent still needs,
 * the least needed going first; with no answer in time, the oldest go first (`context-budget/fit.ts`). Nothing is
 * summarized: a removed result is one tool call away.
 *
 * The engine keeps the compacted messages on the transcript, so later turns and resumes send the same history (the
 * prompt cache breaks once, at the compaction, not every turn), and the judge runs again only once the run grows past
 * the budget again. When removing every old result isn't enough, the call goes as it is: no new way to fail.
 *
 * Older steps read cut for a model that can `expand` them (`context-budget/old-steps.ts`), and older pictures drop
 * past what one request carries (`context-budget/images.ts`).
 */
export {
  CHARS_PER_TOKEN,
  CONTEXT_MARGIN,
  contextBudgetTokens,
  estimateRequestTokens,
  MAX_CONTEXT_TOKENS,
} from "./context-budget/estimate";
export { CONTEXT_BUDGET_TIMEOUT_MS, type ContextBudgetReport, fitContextWindow } from "./context-budget/fit";
export { dropOldImages, IMAGES_PER_REQUEST, IMAGES_PER_REQUEST_CHARS } from "./context-budget/images";
export {
  cutOldToolSteps,
  cutResultIds,
  KEEP_TOOL_STEPS,
  LONG_OLD_INPUT,
  LONG_OLD_RESULT,
  sentToolSteps,
} from "./context-budget/old-steps";
export {
  compactToolResults,
  MIN_REMOVABLE_CHARS,
  pickRemovals,
  removableToolResults,
  removedPlaceholder,
  type ToolResultCandidate,
} from "./context-budget/removal";
