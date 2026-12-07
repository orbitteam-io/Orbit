import { cutMarked, cutText } from "../format";
import { redactCredentials } from "../tool-detail";
import { changedLines, changesOf, contentOf, diffText, linesOf, replacementsOf } from "./changes";
import {
  ABOUT_KEYS,
  COMMAND_KEYS,
  DELEGATE_KEYS,
  firstText,
  inputOf,
  PATH_KEYS,
  PATTERN_KEYS,
  SKILL_KEYS,
  textOf,
  todoAtWork,
  URL_KEYS,
  workflowAbout,
} from "./input";
import type { CliProgress, CliToolMeta, CliToolStep, CliToolSummary, CliVerb } from "./kinds";
import { commandLine, workingPath } from "./paths";
import { foundOf, runMeta } from "./results";
import { cliToolShown, knownVerb, shownName, verbOfTool } from "./verbs";

/** How much of a call's result its step keeps. */
export const CLI_OUTPUT_MAX = 1500;
const TARGET_MAX = 300;
const ABOUT_MAX = 120;

type CallResult = { content: string; isError?: boolean };

const masked = (text: string, max: number) => cutMarked(redactCredentials(text), max);

/** Codex's file change writes when it only adds files, and edits otherwise. */
const fileChangeVerb = (changes: { kind: string }[]): CliVerb =>
  changes.length > 0 && changes.every((change) => change.kind === "add") ? "write" : "edit";

/** Lines an edit or a write added and took out; nothing for a change it can't count. */
function lineCounts(input: Record<string, unknown>): CliToolMeta | undefined {
  const content = contentOf(input);
  if (content !== null) return { added: linesOf(content).length };
  const counts = replacementsOf(input).map(({ before, after }) => changedLines(before, after));
  if (counts.length === 0) return undefined;
  let added = 0;
  let removed = 0;
  for (const count of counts) {
    added += count.added;
    removed += count.removed;
  }
  return { added, removed };
}

/**
 * One call as its line: what it did, on what, and once it ended (`result`), what it came to. `cwd` is the folder its
 * CLI works in, relative to the agent's own (a code session's worktree), for the paths it names.
 */
export function cliToolSummary(name: string, input: unknown, result?: CallResult | null, cwd = ""): CliToolSummary {
  const key = name.trim().toLowerCase();
  const fields = inputOf(input);
  const changes = key === "file_change" ? changesOf(fields) : [];
  // Only the table's own names: a tool named `constructor` has no verb.
  const verb = key === "file_change" ? fileChangeVerb(changes) : (knownVerb(key) ?? "other");
  const ok = result?.isError !== true;
  const output = result ? textOf(result.content) : "";
  let target = "";
  let about = "";
  let meta: CliToolMeta | undefined;
  switch (verb) {
    case "read":
    case "edit":
    case "write": {
      const path = changes[0]?.path ?? firstText(fields, PATH_KEYS);
      target = path ? workingPath(path, cwd) : "";
      if (changes.length > 1) meta = { files: changes.length };
      else if (ok && verb !== "read") meta = lineCounts(fields);
      break;
    }
    case "search": {
      target = firstText(fields, PATTERN_KEYS);
      const found = result && ok ? foundOf(key, output) : undefined;
      if (found !== undefined) meta = { found };
      break;
    }
    case "run": {
      const command = firstText(fields, COMMAND_KEYS);
      target = commandLine(command);
      if (result) meta = runMeta(command, output, ok);
      break;
    }
    case "fetch":
      target = firstText(fields, URL_KEYS);
      break;
    case "delegate":
      about = firstText(fields, DELEGATE_KEYS);
      break;
    case "skill":
      target = firstText(fields, SKILL_KEYS);
      break;
    case "workflow":
      about = workflowAbout(fields, input);
      break;
    case "other":
      target = shownName(name);
      about = (key === "todowrite" ? todoAtWork(fields) : "") || firstText(fields, ABOUT_KEYS);
      break;
  }
  const aboutLine = about.split("\n")[0]?.trim() ?? "";
  return {
    verb,
    ...(target ? { target: masked(target, TARGET_MAX) } : {}),
    ...(about ? { about: masked(aboutLine, ABOUT_MAX) } : {}),
    ...(meta ? { meta } : {}),
  };
}

/** Notes Claude Code adds to some results for the model alone, never part of what the call gave back. */
const MODEL_NOTE = /<system-reminder>[\s\S]*?(?:<\/system-reminder>|$)/g;

/** What a call gave back, where its line opens: an edit's or a write's changed lines, else the start of its result. */
function outputOf(verb: CliVerb, input: unknown, result: CallResult | undefined): string {
  const changed = result?.isError !== true && (verb === "edit" || verb === "write");
  const text = (changed ? diffText(inputOf(input)) : "") || textOf(result?.content);
  // Blank lines before and space after go; the first line keeps its indent (a file's numbered lines).
  const shown = text.replace(MODEL_NOTE, "").replace(/^\s*\n|\s+$/g, "");
  return shown ? masked(shown, CLI_OUTPUT_MAX) : "";
}

/**
 * One call of the brain's own as its run keeps it (ADR 0215). `ms`: how long it ran, when the brain told its start.
 * `background`: its work went on after the call (a workflow, a subagent it didn't wait for), so the call only said in
 * words for the model that it started, and there is nothing of it to open.
 */
export function cliToolStep(
  call: { id: string; name: string; input?: unknown; result?: CallResult },
  options: { cwd?: string; ms?: number; background?: boolean } = {},
): CliToolStep {
  const summary = cliToolSummary(call.name, call.input, call.result ?? null, options.cwd);
  const output = options.background ? "" : outputOf(summary.verb, call.input, call.result);
  const ms = options.ms;
  return {
    id: cutText(call.id, 128),
    name: cutText(call.name, 128),
    ...summary,
    ok: call.result?.isError !== true,
    ...(output ? { output } : {}),
    ...(ms !== undefined && Number.isFinite(ms) ? { ms: Math.max(0, Math.round(ms)) } : {}),
  };
}

type ToldAgent = { label: string; phase?: string; state: "running" | "done" | "failed"; calls?: number; tool?: string };

/** How a subagent or a workflow is getting on, as a computer brain told it (`tool_progress`), in the apps' terms. */
export function cliProgress(
  told: {
    kind: "agent" | "workflow";
    step?: { name: string; input?: unknown };
    calls?: number;
    agents?: ToldAgent[];
    ended?: { failed?: boolean };
  },
  cwd = "",
): CliProgress {
  const step = told.step;
  const now = step && cliToolShown(step.name) ? cliToolSummary(step.name, step.input ?? {}, null, cwd) : null;
  const agent = (one: ToldAgent) => ({
    label: masked(one.label, ABOUT_MAX),
    ...(one.phase ? { phase: masked(one.phase, ABOUT_MAX) } : {}),
    state: one.state,
    ...(one.calls ? { calls: one.calls } : {}),
    ...(one.tool ? { verb: verbOfTool(one.tool) } : {}),
  });
  return {
    kind: told.kind,
    ...(now ? { now } : {}),
    ...(told.calls ? { calls: told.calls } : {}),
    ...(told.agents ? { agents: told.agents.map(agent) } : {}),
    ...(told.ended ? { ended: true as const, ...(told.ended.failed ? { failed: true as const } : {}) } : {}),
  };
}
