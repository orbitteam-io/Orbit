/**
 * A computer brain's own tool calls (ADR 0215: Claude Code's Read, Grep, Edit, Bash…, Codex's commands and file
 * changes, the other CLIs' alike) as the quiet lines a terminal shows: what it did (`verb`), on what (`target`: a file
 * as the folder it works in reads it, a pattern, a command, an address) and what it came to (`meta`), from the call's
 * input and result as the runner forwards them (`tool_call` with `executed`). Pure: the executor keeps each on the
 * run's trail (a `context` step with `cliTool`) and tells it live (`agent.step`). In `cli-tools/*`: the shapes
 * (`kinds.ts`), the tools' verbs (`verbs.ts`), reading an input (`input.ts`), paths and commands (`paths.ts`), what
 * changed (`changes.ts`), what searches and commands came to (`results.ts`), and the lines (`summary.ts`).
 */
export { changedLines } from "./cli-tools/changes";
export {
  CLI_VERBS,
  type CliProgress,
  type CliProgressAgent,
  type CliToolMeta,
  type CliToolStep,
  type CliToolSummary,
  type CliVerb,
} from "./cli-tools/kinds";
export { workingPath } from "./cli-tools/paths";
export { CLI_OUTPUT_MAX, cliProgress, cliToolStep, cliToolSummary } from "./cli-tools/summary";
export { cliToolShown, verbOfTool } from "./cli-tools/verbs";
