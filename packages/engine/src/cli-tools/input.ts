import { isJsonObject } from "../format";

export const textOf = (value: unknown) => (typeof value === "string" ? value : "");

/** One whole string field of a JSON text: `"key": "value"`, its value still escaped. */
const STRING_FIELD = /"([A-Za-z_]+)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;

/**
 * A call's input as a record. One the runner cut, `{ truncated: <the start of its JSON> }` (a write of a long file),
 * gives the whole string fields that start holds, the first of each name, so its path or command still reads.
 */
export function inputOf(input: unknown): Record<string, unknown> {
  if (!isJsonObject(input)) return {};
  if (typeof input.truncated !== "string" || Object.keys(input).length !== 1) return input;
  const fields: Record<string, unknown> = {};
  for (const [, key = "", value = ""] of input.truncated.matchAll(STRING_FIELD)) {
    if (key === "" || Object.hasOwn(fields, key)) continue;
    try {
      fields[key] = JSON.parse(`"${value}"`);
    } catch {
      // Not a whole JSON string: it stays out.
    }
  }
  return fields;
}

/** The first of `keys` the input holds as words, trimmed; a command given as a list of words is joined by spaces. */
export function firstText(input: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = input[key];
    const words =
      Array.isArray(value) && value.every((word) => typeof word === "string") ? value.join(" ") : textOf(value);
    const trimmed = words.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

export const PATH_KEYS = [
  "file_path",
  "notebook_path",
  "filePath",
  "target_file",
  "path",
  "file",
  "target_directory",
  "relative_workspace_path",
  "directory",
] as const;
export const PATTERN_KEYS = ["pattern", "query", "regex", "search_term", "glob_pattern", "glob"] as const;
export const COMMAND_KEYS = ["command", "cmd"] as const;
export const URL_KEYS = ["url", "uri"] as const;
export const ABOUT_KEYS = ["description", "subject", "prompt", "skill"] as const;
/** A subagent's task: its short description, else its prompt. */
export const DELEGATE_KEYS = ["description", "prompt"] as const;
/** The skill it used. */
export const SKILL_KEYS = ["skill", "name", "command"] as const;
/** A workflow its caller named; else its script's own `meta` tells what it does. */
const WORKFLOW_KEYS = ["name", "description"] as const;
const scriptMeta = (key: "description" | "name") => new RegExp(`\\b${key}\\s*:\\s*(["'\`])([^"'\`\\n]{1,200})\\1`);

/** A JSON text's escapes undone (`\n`, `\"`, `ó`…), for a string the runner cut before it ended. */
const unescapeJson = (text: string) =>
  text.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, code: string) => {
    if (code.length === 5) return String.fromCharCode(Number.parseInt(code.slice(1), 16));
    if (code === "n") return "\n";
    if (code === "t") return "\t";
    return code;
  });

/**
 * What a workflow does: its name, else its script's `meta` description or name, else the script's file. A script
 * longer than the runner forwards whole arrives cut (`{ truncated }`), with its `meta` at its start all the same.
 */
export function workflowAbout(input: Record<string, unknown>, raw: unknown): string {
  const named = firstText(input, WORKFLOW_KEYS);
  if (named) return named;
  const cut = isJsonObject(raw) && typeof raw.truncated === "string" ? unescapeJson(raw.truncated) : "";
  const script = typeof input.script === "string" ? input.script : cut;
  const meta = scriptMeta("description").exec(script)?.[2] ?? scriptMeta("name").exec(script)?.[2];
  if (meta) return meta;
  return typeof input.scriptPath === "string" ? input.scriptPath : "";
}

/** The item of Claude Code's plan (`TodoWrite`) it is working on now. */
export function todoAtWork(input: Record<string, unknown>): string {
  const todos = Array.isArray(input.todos) ? input.todos.filter(isJsonObject) : [];
  const current = todos.find((todo) => todo.status === "in_progress");
  return current ? textOf(current.activeForm) || textOf(current.content) : "";
}
