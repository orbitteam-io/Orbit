import { LIVE_FILE_TOOLS, LIVE_FILES_GROUP } from "../tools/directory";
import type { ToolDefinition } from "../tools/types";

/**
 * A tool group's name in the prompt, keyed by its scope's first part (`drive:write` is `drive`). Looked up with `in`,
 * so a key the object inherits reads as listed, as it always has.
 */
const NAMES: Record<string, string> = {
  "": "Conversation",
  context: "Organization context and memory",
  memory: "Your notes (memory)",
  drive: "Files (Drive)",
  issues: "Issues",
  calendar: "Calendar",
  skills: "Skills",
  schedule: "Schedule and reminders",
  wiki: "Organization wiki",
  sandbox: "Code",
  browser: "Browser",
  setup: "Workspace setup",
  vault: "Vault",
  github: "GitHub",
  sentry: "Sentry",
  linear: "Linear",
  // Live files (ADR 0196 §6) share the Drive's scopes but get a name of their own (`LIVE_FILE_TOOLS`).
  [LIVE_FILES_GROUP]: "Spreadsheets, presentations and canvases",
};

const head = (scope: string) => scope.split(":")[0] ?? "";

type Grouped = Pick<ToolDefinition, "scope"> & { name?: string; connectionId?: string | null };

/** The group a tool is listed under. */
export function groupName(tool: Grouped): string {
  const builtInLiveFile = tool.name !== undefined && LIVE_FILE_TOOLS.has(tool.name) && !tool.connectionId;
  if (builtInLiveFile) return NAMES[LIVE_FILES_GROUP] as string;
  const key = head(tool.scope);
  if (key in NAMES) return NAMES[key] as string;
  return key.startsWith("custom") ? "Organization tools" : key.slice(0, 1).toUpperCase() + key.slice(1);
}

/** A scope's group as a key the apps label: every custom connector is `custom`, "" is the conversation. */
const groupKey = (scope: string) => {
  const key = head(scope);
  return key.startsWith("custom") ? "custom" : key;
};

/** The groups a set of scopes reaches, as stable keys (`drive`, `github`…), without the conversation. */
export function capabilityKeys(scopes: string[]) {
  const keys = new Set(scopes.map(groupKey));
  keys.delete("");
  return [...keys];
}
