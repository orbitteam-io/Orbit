/** What a computer brain's own call did, as its line in the run's work says it. */
export const CLI_VERBS = [
  "read",
  "search",
  "edit",
  "write",
  "run",
  "fetch",
  "delegate",
  "skill",
  "workflow",
  "other",
] as const;
export type CliVerb = (typeof CLI_VERBS)[number];

/** What a call came to, as counts the apps put in words: "+2 −1", "3 places", "15 passed", "exit 1". */
export interface CliToolMeta {
  /** Lines an edit or a write added and took out (a write takes out none it can tell). */
  added?: number;
  removed?: number;
  /** Places a search found, files or matches, as the tool counted them. */
  found?: number;
  /** Files one change touched, when more than one (Codex's file changes). */
  files?: number;
  /** Tests a command ran, by its test runner's own summary. */
  passed?: number;
  failed?: number;
  /** The exit code of a command that failed. */
  exit?: number;
}

export interface CliToolSummary {
  verb: CliVerb;
  target?: string;
  /** With `other` and the like: what it was for (a subagent's description, the plan's item at work, a prompt). */
  about?: string;
  meta?: CliToolMeta;
}

/** One call kept on the run's trail (a `context` step's `cliTool`): its line, how it went and what it gave back. */
export interface CliToolStep extends CliToolSummary {
  id: string;
  name: string;
  ok: boolean;
  /** The start of what it gave back, masked: for an edit or a write, the lines it changed. */
  output?: string;
  /** From its start (`tool_started`) to its end, when the brain told both. */
  ms?: number;
}

/** One agent of a workflow, as the apps show it (`CliProgress.agents`). */
export interface CliProgressAgent {
  /** The workflow's name for it. */
  label: string;
  /** Its phase's title. */
  phase?: string;
  state: "running" | "done" | "failed";
  /** How many calls it made so far. */
  calls?: number;
  /** What its latest call does, by its tool alone: the workflow doesn't tell that call's input. */
  verb?: CliVerb;
}

/**
 * How a subagent or a workflow is getting on (ADR 0215), as the apps show it live (`agent.tool.progress`): the
 * subagent's call running now as its line, how many calls it made, a workflow's agents, and its end.
 */
export interface CliProgress {
  kind: "agent" | "workflow";
  now?: CliToolSummary;
  calls?: number;
  agents?: CliProgressAgent[];
  ended?: true;
  failed?: true;
}
