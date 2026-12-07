import { UNDOABLE_TOOLS } from "../agent-actions";
import {
  type DirectoryRole,
  deferrableGroups,
  directoryRole,
  isCore,
  ON_DEMAND_FIND,
  ON_DEMAND_USE,
  turnMeans,
} from "../tools/directory";
import { isSensitive } from "../tools/gateway";
import type { ToolDefinition } from "../tools/types";
import { groupName } from "./groups";
import {
  BROWSER_GUIDANCE,
  CAPABILITIES_LIMIT,
  DESKTOP_GUIDANCE,
  GITHUB_GUIDANCE,
  GITHUB_TOOLS_GUIDANCE,
  KEEP_RUNNING_GUIDANCE,
  PERSON_BROWSER_GUIDANCE,
  VAULT_GUIDANCE,
  VAULT_LIST_GUIDANCE,
} from "./guidance";

type Tool = Pick<ToolDefinition, "name" | "description" | "scope" | "sensitive" | "connectionId" | "connectorLabel">;

const code = (name: string) => `\`${name}\``;

/** One connection's tools: by name, or, for a big one, the directory that searches them (`tools/directory.ts`). */
interface Connector {
  label: string;
  names: string[];
  directory: DirectoryRole | null;
}

/** The run's own tools by group and its connections, in name order. */
function sortTools(tools: Tool[], onDemand: DirectoryRole | undefined) {
  const groups = new Map<string, string[]>();
  /** Groups holding a tool that isn't core: the others are named without their tools. */
  const mixed = new Set<string>();
  const connectors = new Map<string, Connector>();
  for (const tool of [...tools].sort((a, b) => a.name.localeCompare(b.name))) {
    if (tool.connectionId) {
      let entry = connectors.get(tool.connectionId);
      if (!entry) {
        entry = { label: tool.connectorLabel ?? groupName(tool), names: [], directory: null };
        connectors.set(tool.connectionId, entry);
      }
      const role = directoryRole(tool as ToolDefinition);
      if (role) entry.directory = role;
      else entry.names.push(code(tool.name));
      continue;
    }
    // The on-demand pair (ADR 0043) gets its own line further down.
    if (onDemand && (tool.name === ON_DEMAND_FIND || tool.name === ON_DEMAND_USE)) continue;
    const group = groupName(tool);
    if (!isCore(tool as ToolDefinition)) mixed.add(group);
    groups.set(group, [...(groups.get(group) ?? []), code(tool.name)]);
  }
  return { groups, mixed, connectors };
}

function toolLines(tools: Tool[], onDemand: DirectoryRole | undefined, noComputer: boolean) {
  const { groups, mixed, connectors } = sortTools(tools, onDemand);
  const lines: string[] = [];
  // Every run lists a core group's tools with their definitions, so here the group's name is enough.
  const core = [...groups.keys()].filter((group) => !mixed.has(group));
  if (core.length > 0) lines.push(`- Your tools for: ${core.join(", ")}`);
  for (const [group, names] of groups) if (mixed.has(group)) lines.push(`- ${group}: ${names.join(", ")}`);
  for (const { label, names, directory } of connectors.values()) {
    lines.push(
      directory
        ? `- ${label} (${directory.tools.length} tools): find the one you need with \`${directory.prefix}_find_tools\`, then run it with \`${directory.prefix}_use_tool\`.`
        : `- ${label}: ${names.join(", ")}`,
    );
  }
  const web = noComputer ? "." : "; when none can be connected and it has a web version, use that in your browser.";
  const connectApp = `Search before saying you can't do something. For an app you have no tools for (Google Drive, Gmail…), \`${ON_DEMAND_FIND}\` also says how to get it: guide the person to connect it instead of saying it doesn't exist${web}`;
  if (onDemand?.every) {
    lines.push(
      `- Search all your tools by what you need with \`${ON_DEMAND_FIND}\` (and run any of them with \`${ON_DEMAND_USE}\`). ${connectApp}`,
    );
  } else if (onDemand) {
    const more = deferrableGroups(onDemand.tools).map((group) => `${group.label} (${group.tools.length})`);
    lines.push(
      `- On demand: ${more.join(", ")}. Find the one you need with \`${ON_DEMAND_FIND}\` and run it with \`${ON_DEMAND_USE}\` (also any tool named here that isn't in your tool list). ${connectApp}`,
    );
  }
  return { lines, connectors };
}

/**
 * How to use what the run has. `reach` is every tool it can get to, loaded or on demand; `loaded` only the ones in its
 * list, for the lines that only make sense once a group is loaded.
 */
function guidanceLines(reach: Set<string>, loaded: Set<string>, noComputer: boolean) {
  const lines: string[] = [];
  const add = (when: boolean, line: string) => {
    if (when) lines.push(line);
  };
  add(
    loaded.has("create_artifact"),
    '- Requests for a PDF (or Word file): create a document with `create_artifact` (kind `document`); the file\'s card offers "Download PDF".',
  );
  add(
    loaded.has("run_code"),
    "- If a command fails because of the network (DNS, connection refused), say exactly what the tool says about it; don't blame permissions.",
  );
  const github = reach.has("git_clone") || [...reach].some((name) => name.startsWith("github_"));
  add(github, noComputer ? GITHUB_TOOLS_GUIDANCE : GITHUB_GUIDANCE);
  add(reach.has("browser_read"), BROWSER_GUIDANCE);
  add(reach.has("chrome_do"), PERSON_BROWSER_GUIDANCE);
  add(reach.has("desktop_do"), DESKTOP_GUIDANCE);
  add(reach.has("vault_list"), noComputer ? VAULT_LIST_GUIDANCE : VAULT_GUIDANCE);
  add(
    loaded.has("schedule_reminder"),
    "- You can schedule reminders and routines: `schedule_reminder` (once, in the time zone of whoever asked) and `create_routine` (recurring; with `channel` it posts straight to that channel, not to this conversation). To change a routine that already exists (instructions, time, where it answers), use `list_routines` and `update_routine`, also when the person describes the change as how you handle something a routine does ('quando entrar um erro…'); never say it can't be changed. Confirm the time with the words the tool returns; if the time is ambiguous, ask first with `ask_user`. A routine works while nobody watches, with everything you can use, and speaks only when there is news (`report` when_new); set `report` always when people want a report every time.",
  );
  add(loaded.has("keep_running"), KEEP_RUNNING_GUIDANCE);
  add(
    loaded.has("schedule_action"),
    "- A connected app's action for later (a post at a set time, a message to send tomorrow): prepare it with `schedule_action`, with its exact tool and full content. The person approves that exact action now and it goes out by itself at its time; a reminder or routine would only ask them then. To change its content or time, call it again with `replaces`. Merge, deploy and rollback can't be approved ahead.",
  );
  const scripts = reach.has("run_code")
    ? ", and keep a script you will run again in `scripts/` in your folder (in the shared folder instead, when your computer has one, if other agents will use it)"
    : "";
  add(
    reach.has("save_how_to"),
    `- When something took figuring out (several tries, a new API, a script), save how you did it with \`save_how_to\` before you answer${scripts}. Next time, find it there and reuse it.`,
  );
  add(
    reach.has("update_skill"),
    "- A skill you used was wrong, missed a step or hit a pitfall: fix it with `update_skill` before your turn ends, in its language (only skills you used).",
  );
  // Installing and making skills share one line, since every DM's prompt carries it (turns-eval.test.ts caps its size).
  const make = reach.has("create_skill") ? "Asked to make one: `create_skill`. " : "";
  const notThere = "Never a repository or your CLI's own skills folder (~/.claude/skills…).";
  if (reach.has("offer_install_skill")) {
    lines.push(
      `- To install a skill: \`offer_install_skill\`. ${make}${notThere} To update installed ones from their links: \`update_skill_from_source\`.`,
    );
  } else add(make !== "", `- ${make}${notThere}`);
  add(
    reach.has("request_settings_change"),
    "- A skill, a channel, approvals or another setting of your own you lack: ask with `request_settings_change`, a card a person approves. Never steps by hand, never a can't.",
  );
  add(
    loaded.has("share_artifact"),
    "- A request for a file you already made (here, in a DM or in another channel): find it with `list_artifacts` and bring it with `share_artifact` instead of creating it again.",
  );
  add(
    loaded.has("show_image"),
    "- A picture you are talking about whose address you have (a photo, a product, a cover): `show_image` puts it on your reply for people to see. Never leave it as a bare link, and never write Markdown image syntax: it isn't drawn.",
  );
  return lines;
}

/** What runs at once with Undo, and what waits for a person's approval. */
function approvalLines(tools: Tool[], connectors: Map<string, Connector>) {
  const lines: string[] = [];
  const undoable = tools.filter((tool) => UNDOABLE_TOOLS.has(tool.name) && !isSensitive(tool)).map((t) => code(t.name));
  if (undoable.length > 0) {
    lines.push(
      `Done right away, no approval (the person sees each change under your reply with Undo for a few minutes): ${undoable.join(", ")}.`,
    );
  }
  const asks = tools.filter((tool) => isSensitive(tool)).map((tool) => code(tool.name));
  // A directory's search marks which of its tools ask, so they are counted, not named.
  for (const { label, directory } of connectors.values()) {
    const count = directory?.tools.filter((tool) => isSensitive(tool)).length ?? 0;
    if (count > 0) asks.push(`${count} ${label} tools (its search marks them)`);
  }
  if (asks.length > 0) {
    lines.push(
      `Need a person's approval (you ask, someone approves in the chat): ${asks.join(", ")}. Calling one posts the request with only the text of that turn: write there what you found and why.`,
    );
  }
  return lines;
}

/**
 * The "What you can do" section of an agent's system prompt, made from the tools this run was granted so it can't
 * drift from its permissions: the tools by group (each one's description is in its schema), the groups on demand
 * (ADR 0043), how to use some of them, what needs a person's approval, connectors not usable yet, and the limit.
 * `noComputer` is the right hand with no computer at all (ADR 0137, ADR 0175): nothing points it to a browser, a
 * shell or a clone.
 */
export function describeCapabilities(
  tools: Tool[],
  pending: { label: string; reason: string }[] = [],
  noComputer = false,
) {
  const lines = ["# What you can do"];
  let means: string[] = [];
  if (tools.length === 0) {
    lines.push(
      "You only write messages in this chat: you have no tools and you don't act outside this conversation (files, code, external systems).",
    );
  } else {
    lines.push("You can:");
    const finder = tools.find((tool) => tool.name === ON_DEMAND_FIND);
    const onDemand = finder ? directoryRole(finder as ToolDefinition) : undefined;
    const listed = toolLines(tools, onDemand, noComputer);
    lines.push(...listed.lines);
    const reach = new Set([...tools, ...(onDemand?.tools ?? [])].map((tool) => tool.name));
    means = turnMeans(reach);
    lines.push(...guidanceLines(reach, new Set(tools.map((tool) => tool.name)), noComputer));
    lines.push(...approvalLines(tools, listed.connectors));
  }
  if (pending.length > 0) {
    lines.push("Organization connectors you can't use yet:", ...pending.map((p) => `- ${p.label}: ${p.reason}`));
    lines.push(
      "If someone asks for something from these connectors, say exactly what is missing and who can fix it. Never say the connector doesn't exist.",
    );
  }
  // After what the agent lacks (approvals, connectors not usable yet): what it has on its own.
  if (means.length > 0) lines.push(`## Your means\n${means.map((m) => `- ${m}`).join("\n")}`);
  lines.push(CAPABILITIES_LIMIT);
  return lines.join("\n");
}
