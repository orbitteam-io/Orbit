import type { DecidedBy } from "../events";

/** An agent the router may pick, already allowed by code: a member of the channel, active, answering on its own. */
export interface RoutingCandidate {
  agentId: string;
  handle: string;
  name: string;
  role: string;
  /** The start of its instructions, so a step knows what it does. */
  about: string;
  /** What its scopes reach ("Files (Drive), GitHub"), so "should it answer" weighs whether it can help at all. */
  can?: string;
  /**
   * The right hand, in no channel (ADR 0137). It answers only what fits it best (a step's pick, or the agent spoken
   * to), never as a channel's only agent nor as a rule's default, and only where the channel has agents.
   */
  rightHand?: boolean;
}

/** One message as a step reads it. */
export interface RoutingLine {
  /** A person's name, or an agent's `@handle`. */
  author: string;
  body: string;
  /** Whom it names by @ or by name, its author aside: people by name, agents as `@handle`. */
  names?: string[];
}

export interface RoutingInput {
  orgId: string;
  channel: { id: string; name: string; topic: string };
  /**
   * What is decided on: the message, after the same person's messages just before it that go with it
   * (`RouterDeps.quietMs`, cut together to `ROUTER_MESSAGE_CHARS`), one a line, with everyone they name.
   */
  message: RoutingLine & { id: string };
  /** The conversation before it (`ROUTER_SLICE`), oldest first. */
  thread: RoutingLine[];
  candidates: RoutingCandidate[];
  /** The agent this person was just talking to, by handle, if any (continuity). */
  continuityHandle?: string | null;
  /** The channel's only agent, by handle, when the author is the only person there: what they write is for it. */
  aloneWith?: string | null;
  /** Who wrote it; null when an agent did. */
  authorUserId?: string | null;
  /** A rule picks already (a reply to an agent, a person alone with one): a slow step leaves it to the rule. */
  ruleDecides?: boolean;
  /**
   * A personal workspace (ADR 0159): one person, maybe with family, and their agents. There most messages are the
   * person talking to the agents, not people talking among themselves.
   */
  personal?: boolean;
}

export interface RoutingResult {
  /** A score from 0 to 1 per candidate; a missing one is 0. */
  agents: { agentId: string; score: number }[];
  /** How likely the message needs any agent, where the step says. */
  needsAgent?: number;
  /** How likely another agent in the conversation already answered it (then nobody repeats it). */
  alreadyAnswered?: number;
  /**
   * How likely it speaks to every agent and each has its own answer ("everyone, say your name"). Under
   * `FOR_EVERYONE_THRESHOLD`, or missing, one agent answers: the best.
   */
  forEveryone?: number;
  /**
   * The agent a person's message speaks to, when the step is sure (`withAddressee`): whom they talk to now, over who
   * spoke last and over the agent whose message they replied to once that is picked.
   */
  addressee?: string;
  /**
   * The agent the step's tie-break finds best placed (Gyro's Choice, by role and reach among the agents) and how
   * sure it is. Past `CLEAR_CHOICE` the message fits it better than any other.
   */
  best?: { agentId: string; confidence: number };
  /** The deciding step's own words: model text, stored after the step's name and never shown. */
  reason?: string;
  /**
   * A purely social message (hello, good night, bye, thanks, ok, congratulations) that needs no real answer: `react`
   * with one fitting `emoji`. Missing where the step doesn't say; then `socialReaction` reads the emoji alone.
   */
  social?: { react: boolean; emoji: string };
  /** The usage record of the step's call, if it made one. */
  usageRecordId?: string;
  /** The step that actually decided (`gyro`, `llm:<model>`, `plan:<kind>`), when it isn't the configured one. */
  strategy?: string;
  /** The step that picked, for the receipt (ADR 0074). */
  decidedBy?: DecidedBy;
  /** Steps before it that failed (`gyro: TypeSafe answered 529`): the decision's `error`. */
  failures?: string[];
}

/**
 * Ranks the candidates for one message (docs/adr/0013-router.md). A step only scores agents code already allowed:
 * it never adds one nor grants anything, and the policy (threshold, `maxAgents`, hops) is `routeMessage`'s.
 *
 * The router asks a chain of steps (`routeChain`, ADR 0074): Gyro, a small model, the author's own plan. Another one
 * (an outside classifier switched on by env) comes in through `JobDeps.router.strategy` and records its usage too.
 */
export interface RouterStrategy {
  readonly name: string;
  /** False while the step can read no message (Gyro without a usable key); the chain takes the first one on's name. */
  on?(): boolean;
  decide(input: RoutingInput): Promise<RoutingResult>;
}

/** A step that can't read this message (no key, no sign-in): the next decides, and nothing is recorded. */
export class RouterSkip extends Error {
  constructor(message = "not available") {
    super(message);
    this.name = "RouterSkip";
  }
}

/** A step's answer that isn't the JSON asked for: it failed, and the next step decides. */
export class RouterOutputError extends Error {
  constructor() {
    super("the answer wasn't JSON");
    this.name = "RouterOutputError";
  }
}

/** No step could read the message; `failures` holds the ones that tried. */
export class RouterChainEnd extends Error {
  constructor(readonly failures: string[]) {
    super(failures.join("; ") || "no step could read the message");
    this.name = "RouterChainEnd";
  }
}
