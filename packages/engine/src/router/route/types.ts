import type { PubSub } from "@cyryx-orbit/adapters";
import type { Database } from "@cyryx-orbit/db";
import type { DecidedBy } from "../../events";
import type { MachineCaller } from "../../machine-hub";
import type { AgentRun } from "../../runs";
import type { RouterPolicy } from "../select";
import type { RouterStrategy } from "../types";

/** What each step of the chain can use for an organization right now, for `ai-status`. */
export interface RoutingSetup {
  /** Gyro picks: a key whose owner sees it working (a limit or an outage doesn't count) puts it first in the chain. */
  gyro(): Promise<boolean>;
  /** The organization's small model, or null. */
  smallModel(orgId: string): Promise<string | null>;
  /** The computers of the plan step; null where that step is off (the Cloud). */
  plans: Pick<MachineCaller, "status"> | null;
}

export interface RouterDeps {
  db: Database;
  /** The steps that read a message, in their order (`routeChain`): Gyro, a small model, the author's plan. */
  strategy: RouterStrategy;
  policy: RouterPolicy;
  /** Whether the organization has any AI (`orgHasAi`). Without this hook the strategy is always asked. */
  hasAi?(orgId: string): Promise<boolean>;
  /** What picks right now, for `ai-status`. */
  routing?: RoutingSetup;
  /**
   * Whether the workspace spent its platform AI for the month (`limits.ts`), only for a chain that bills it. Then
   * nobody is picked unless `routing` names a small model of the workspace's own.
   */
  platformCapReached?(orgId: string): Promise<boolean>;
  /**
   * The agents of `agentIds` out of office now (`outOfOfficeIds`, ADR 0084 §12): their plan or budget ran out, so a
   * message that names none of them doesn't reach them. Without this hook nobody is out.
   */
  outOfOffice?(orgId: string, agentIds: string[]): Promise<Set<string>>;
  /**
   * How close one person's messages must be to count as one request (`ROUTER_QUIET_MS` on a server): the next one,
   * already in, decides for both, and a decided one reads those right before it. Never a wait. Absent or 0: each
   * message stands alone.
   */
  quietMs?: number;
  /** Where an agent's reaction to a person's social message shows live (`RoutingResult.social`). */
  pubsub?: PubSub;
}

export interface RouteResult {
  runs: AgentRun[];
  skipped?:
    | "message_missing"
    | "not_a_person"
    | "has_mentions"
    | "hop_limit"
    | "no_candidates"
    | "already_routed"
    | "org_paused"
    | "org_deleting"
    /** A line of an agent that the server wrote (`SYSTEM_LINE_META`): no other agent chimes in on it. */
    | "system_line"
    /** An agent's message that names nobody and asks nothing: no other agent chimes in on it. */
    | "asks_nobody"
    /**
     * The channel's responsible agent spoke (ADR 0095). It answers for the team, so no colleague chimes in; it asks
     * one (`ask_agent`) or hands work over (`tell_agent`) when it needs to.
     */
    | "lead_spoke"
    /** The same person's next message, right after, is one the router decides on too: that one decides for both. */
    | "continued";
  selected?: string[];
  /** The candidates the strategy weighed (receipts: "seen by"). */
  seenBy?: string[];
  /** The agent this person talks to now: the one the message speaks to, else the one they were talking to. */
  continuityAgentId?: string | null;
  /** For the receipt: `no_ai`, or `mention_needed` (no step could read it and no rule fit). Never a model's words. */
  reason?: string;
  /** With `no_ai`: the workspace waits for its first plan, so nothing reads the message. */
  held?: true;
  /** The step that picked (receipts). */
  decidedBy?: DecidedBy;
  /** A person's social message (a greeting, thanks, an ok) nobody answers: one agent's reaction instead. */
  reacted?: { agentId: string; reaction: string };
}
