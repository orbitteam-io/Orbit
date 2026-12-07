import { PERMISSION_TOOL } from "@cyryx-orbit/adapters";
import type { CliVerb } from "./kinds";

/**
 * The CLIs' own tools, lower-cased, by what they do: Claude Code's, Codex's, then the other CLIs' names. `agent` (and
 * `task`, its name before Claude Code 2.1.63) is a subagent of its own; `skill` and `workflow` (subagents together)
 * are ADR 0215's.
 */
const VERB_OF = new Map<string, CliVerb>([
  ["agent", "delegate"],
  ["task", "delegate"],
  ["skill", "skill"],
  ["workflow", "workflow"],
  ...["read", "notebookread", "ls", "read_file", "view", "list", "list_dir", "list_files"].map(
    (name) => [name, "read"] as const,
  ),
  ...["grep", "glob", "websearch", "grep_search", "file_search", "codebase_search", "search", "web_search"].map(
    (name) => [name, "search"] as const,
  ),
  ...[
    "edit",
    "multiedit",
    "notebookedit",
    "apply_patch",
    "edit_file",
    "search_replace",
    "str_replace",
    "patch",
    "delete",
  ].map((name) => [name, "edit"] as const),
  ...["write", "write_file", "create_file"].map((name) => [name, "write"] as const),
  ...[
    "bash",
    "powershell",
    "shell",
    "local_shell",
    "exec_command",
    "run_terminal_cmd",
    "run_terminal_command",
    "run_command",
  ].map((name) => [name, "run"] as const),
  ...["webfetch", "fetch", "web_fetch"].map((name) => [name, "fetch"] as const),
]);

/** The verb of a tool the table knows by this name, as it is written (trimmed, lower-cased), or undefined. */
export const knownVerb = (key: string): CliVerb | undefined => VERB_OF.get(key);

/** What a CLI's own tool does, by its name alone; "other" for one the table doesn't know. */
export const verbOfTool = (name: string): CliVerb => knownVerb(name.trim().toLowerCase()) ?? "other";

/** Calls of its own that aren't part of its work: looking up our deferred tools, and the computer's permission check. */
const NOT_WORK = new Set(["toolsearch", PERMISSION_TOOL]);

/** Whether a call of the brain's own is a line of its work (ADR 0215). */
export const cliToolShown = (name: string) => {
  const trimmed = name.trim();
  return trimmed !== "" && !NOT_WORK.has(trimmed.toLowerCase());
};

/** How a tool with no verb of its own is named: another MCP server's tool as `server.tool`. */
export const shownName = (name: string) => name.trim().replace(/^mcp__([^_]+(?:_[^_]+)*)__(.+)$/, "$1.$2");
