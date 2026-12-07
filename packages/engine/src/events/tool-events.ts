import type { CliProgress, CliToolSummary } from "../cli-tools";
import type { InThread, OfRun } from "./place";

/**
 * A tool call began (`tool`, its name, with `connector`, the app, for an MCP tool) or ended (`tool` null, with its
 * `toolUseId`). The start can carry what the agent wrote just before it (`said`, from `takeStepWords`) and, for some
 * tools, what it runs; the end says whether it failed, never with the error itself, which can carry data.
 */
export type AgentToolEvent = OfRun & {
  type: "agent.tool";
  tool: string | null;
  connector?: string;
  /** The service it works in, whose logo the apps draw (`ToolDefinition.service`), or a custom server's own icon. */
  service?: string;
  serviceIcon?: string;
  /**
   * For built-in tools, a label of at most 80 characters: the skill, the issue (#131 or its title), the Drive file,
   * or the command a permission check asks about (Claude Code's own description of it, or its program and first
   * argument).
   */
  detail?: string;
  /** The model's id for this call, which its live output names. */
  toolUseId?: string;
  said?: string;
  /** `run_code`'s code, at most 4 KB, with secrets masked. */
  code?: { language: string; source: string };
  /** `permission_prompt`'s whole command on one line, at most 1,000 characters, with credentials masked. */
  command?: string;
  /** The end: the tool answered with an error. */
  failed?: boolean;
  /** A failed end: the gateway turned down its arguments and the tool never ran. */
  slip?: boolean;
  /** The end: it didn't run, because it waits on a person (an approval, a question, a secret). */
  held?: boolean;
  /** The end: an "Aprovar sempre" rule let it through without asking; whose rule, and whether it was for reads. */
  autoApproved?: { by: string | null; reads: boolean };
  /** The end of a permission check that refused (`failed`): the policy's own reason, for the agent. */
  why?: string;
  /** With `why`: the refusal's code (`person`, `outside`…), which the apps put in the person's words. */
  refusal?: string;
  /**
   * A permission check that waits on a person: its request, on the `held` end; without a `toolUseId`, the person's
   * answer to it (`failed` for a no), which closes the line that was waiting.
   */
  requestId?: string;
};

/**
 * A call a computer brain made on its own (Claude Code's Read or Grep, Codex's shell) with no `agent.tool` for it,
 * told once it ended: its name and words (`said`) are the waiting row's step line until the next call. In a code
 * session (ADR 0215), the call's line in the run's work: its id and what it does to what (`cli`), told as it starts
 * and again when it ended (`ended`, with `failed` for an error) with what came of it; an end of a call already told
 * at its start has no words. Not stored.
 */
export type AgentStepEvent = OfRun & {
  type: "agent.step";
  tool: string;
  said?: string;
  toolUseId?: string;
  cli?: CliToolSummary;
  ended?: true;
  failed?: true;
};

/**
 * A computer brain's own subagent or workflow at work (ADR 0215), by the call that started it: what it does now, how
 * many calls it made, a workflow's agents, and its end. Not stored.
 */
export type AgentToolProgressEvent = OfRun & {
  type: "agent.tool.progress";
  toolUseId: string;
  progress: CliProgress;
};

/** What a command on a computer prints while it runs, sent in bursts, at most 64 KB a call. */
export type AgentToolOutputEvent = OfRun & {
  type: "agent.tool.output";
  toolUseId?: string;
  stream: "stdout" | "stderr";
  text: string;
};

/** Who holds a browser profile an agent waits for, since when. */
type ProfileHolder =
  | { type: "agent"; agentId: string; since: string }
  | { type: "person"; userId: string; since: string };

/**
 * The agent's browser command waits for a profile that another agent or a person has (ADR 0110), and its card names
 * who; `wait` null once it got its turn or gave up.
 */
export type AgentBrowserWaitingEvent = OfRun & {
  type: "agent.browser.waiting";
  wait: { profileId: string; name: string; holder: ProfileHolder } | null;
};

/**
 * An agent asked another one (`ask_agent`, ADR 0034) or handed it work (`kind` `note`, `tell_agent`, ADR 0095): "Deimos
 * asked Infra…". What comes of it arrives later as a notice.
 */
export type AgentConsultingEvent = OfRun & {
  type: "agent.consulting";
  consultedAgentId: string;
  kind?: "note";
};

/**
 * That question, or that work handed off (`kind` `note`), came back answered, expired or failed. `goesOn: false`: work
 * handed off whose result woke nobody (ADR 0095), so the agent that handed it isn't writing. `stillOutAgentId`: a
 * colleague still busy with another part it handed out.
 */
export type AgentConsultedEvent = OfRun & {
  type: "agent.consulted";
  consultedAgentId: string;
  status: "answered" | "expired" | "failed";
  kind?: "note";
  goesOn?: false;
  stillOutAgentId?: string;
};

/**
 * A question or hand-off still out changed and didn't close: the agent asked stopped on a person (an approval, a
 * question, a secret) or on its computer, got back to work, or was given more time. The apps read the conversation's
 * questions again (`GET …/consultations`).
 */
export type AgentConsultationEvent = InThread & {
  type: "agent.consultation";
  runId: string;
  consultationId: string;
};

export type ToolEvent =
  | AgentToolEvent
  | AgentStepEvent
  | AgentToolProgressEvent
  | AgentToolOutputEvent
  | AgentBrowserWaitingEvent
  | AgentConsultingEvent
  | AgentConsultedEvent
  | AgentConsultationEvent;
