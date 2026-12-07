import type { PubSub } from "@cyryx-orbit/adapters";
import {
  and,
  asc,
  type Database,
  desc,
  type Executor,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  ne,
  or,
  schema,
  sql,
} from "@cyryx-orbit/db";
import { audienceSql } from "./audience";
import { summarizeGrants } from "./capabilities";
import { isConfidential } from "./confidential";
import { quotedLine } from "./context";
import { addAgentReaction, isValidReaction, normalizeReaction } from "./context/feedback";
import { createAgentRuns, requesterOf } from "./dispatch";
import { type DecidedBy, MENTION_NEEDED } from "./events";
import { cutText, hasQuestionMark, wordCount } from "./format";
import { appAuthorOf } from "./integrations/author";
import { PLATFORM_CAP } from "./limits";
import type { MachineCaller } from "./machine-hub";
import { wakeForRuns } from "./machine-wake";
import { AGENT_CHIME_IN_MAX_HOP, getMessage, type Message, type ReplyRef } from "./messages";
import { agentOnlyNoticeSql } from "./notices";
import { LEAD } from "./reply-policy";
import { isRightHand, RIGHT_HAND_AUTO, RIGHT_HAND_ROUTING_ABOUT, rightHandReaches } from "./right-hand";
import { parseRouterJson, parseRouterOutput, scoresOf } from "./router/answer";
import { createLlmRouterStrategy, ROUTER_MODEL_TIMEOUT_MS } from "./router/llm";
import { cheapModelForOrg, orgKeyProviders, orgModelProvider, smallModelFor } from "./router/models";
import { ROUTER_MESSAGE_CHARS, ROUTER_SYSTEM, ROUTER_SYSTEM_PERSONAL, routerPrompt, SPOKEN_TO } from "./router/prompt";

import {
  ALREADY_ANSWERED_THRESHOLD,
  asksAddressee,
  DEFAULT_ROUTER_POLICY,
  FOR_EVERYONE_THRESHOLD,
  needGateOf,
  type RouterPolicy,
  SPOKEN_TO_THRESHOLD,
  selectAgents,
  withAddressee,
} from "./router/select";
import { bareEmoji, SOCIAL_REACTIONS, socialChoice, socialReaction, socialReactionValues } from "./router/social";
import {
  RouterChainEnd,
  RouterOutputError,
  RouterSkip,
  type RouterStrategy,
  type RoutingCandidate,
  type RoutingInput,
  type RoutingLine,
  type RoutingResult,
} from "./router/types";
import { ACTIVE_RUN_STATUSES } from "./run-inbox";
import { type AgentRun, KEPT_ON_HOLD, NO_AI } from "./runs";
import { billingHold, OrgDeletingError, standingRefusal } from "./standing";
import { isPersonalWorkspace } from "./workspace-mode";

export {
  ALREADY_ANSWERED_THRESHOLD,
  asksAddressee,
  cheapModelForOrg,
  createLlmRouterStrategy,
  DEFAULT_ROUTER_POLICY,
  FOR_EVERYONE_THRESHOLD,
  orgKeyProviders,
  orgModelProvider,
  parseRouterJson,
  parseRouterOutput,
  ROUTER_MESSAGE_CHARS,
  ROUTER_MODEL_TIMEOUT_MS,
  ROUTER_SYSTEM,
  ROUTER_SYSTEM_PERSONAL,
  RouterChainEnd,
  RouterOutputError,
  type RouterPolicy,
  RouterSkip,
  type RouterStrategy,
  type RoutingCandidate,
  type RoutingInput,
  type RoutingLine,
  type RoutingResult,
  routerPrompt,
  SOCIAL_REACTIONS,
  SPOKEN_TO,
  SPOKEN_TO_THRESHOLD,
  scoresOf,
  selectAgents,
  smallModelFor,
  socialChoice,
  socialReaction,
  withAddressee,
};

const {
  agents,
  agentRuns,
  agentScopes,
  channelMembers,
  connectorConnections,
  channels,
  messages,
  messageReactions,
  users,
  routingDecisions,
  organizationMembers,
} = schema;

/** What each step of the chain can use for an organization now, for `ai-status` (the chain runs only on a message). */
export interface RoutingSetup {
  /** Gyro picks: a key whose owner sees it working (a limit or an outage doesn't count), and the chain starts with it. */
  gyro(): Promise<boolean>;
  /** The organization's small model, or null. */
  smallModel(orgId: string): Promise<string | null>;
  /** The plan step's computers; null where it is off (the Cloud). */
  plans: Pick<MachineCaller, "status"> | null;
}

export interface RouterDeps {
  db: Database;
  /** The steps that read a message, in order (`routeChain`): Gyro, a small model, the author's plan. */
  strategy: RouterStrategy;
  policy: RouterPolicy;
  /** Whether the organization has any AI (`orgHasAi`); without it the strategy is always asked. */
  hasAi?(orgId: string): Promise<boolean>;
  /** What picks now, for `ai-status`. */
  routing?: RoutingSetup;
  /**
   * Whether the workspace used up its platform AI for the month (`limits.ts`): only with a chain that bills it. Then
   * nobody is picked, unless `routing` names a small model of its own.
   */
  platformCapReached?(orgId: string): Promise<boolean>;
  /**
   * The agents among `agentIds` that are out of office now (`outOfOfficeIds`, ADR 0084 §12): their plan or budget ran
   * out, so they aren't candidates for a message nobody mentioned them in. Absent: nobody is.
   */
  outOfOffice?(orgId: string, agentIds: string[]): Promise<Set<string>>;
  /**
   * How close a person's messages are to be one request (`ROUTER_QUIET_MS` on a server): their next one already here
   * decides for both, and one decided reads those right before it. Never a wait. Absent or 0: each is decided alone.
   */
  quietMs?: number;
  /** Where an agent's reaction to a person's social message shows live (`RoutingResult.social`). */
  pubsub?: PubSub;
}

/**
 * What the router reads before the message it decides on: the channel's (or the thread's) newest `messages`
 * from the last `maxAgeMs`, each cut to `charsPerMessage`, the oldest dropped past `chars` in all, plus the
 * message a reply is under. At most about 1,500 tokens: under US$ 0.0002 a decision on Gyro or Claude Haiku 5.5.
 */
export const ROUTER_SLICE = { messages: 12, maxAgeMs: 30 * 60_000, charsPerMessage: 500, chars: 4000 };

/**
 * A person's messages this close are one thing said in a few ("boa tarde walter", "como esta hoje"), read together
 * (`RouterDeps.quietMs`). Nothing waits for it.
 */
export const ROUTER_QUIET_MS = 2500;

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
    /** An agent's line the server wrote (`SYSTEM_LINE_META`): no other agent chimes in on it. */
    | "system_line"
    /** An agent's message that names nobody and asks nothing: no other agent chimes in on it. */
    | "asks_nobody"
    /**
     * The channel's responsible agent spoke (ADR 0095): it answers for the team, so no colleague chimes in on it. It
     * asks one (`ask_agent`) or hands it work (`tell_agent`) when it needs one.
     */
    | "lead_spoke"
    /** The same person's next message right after it is one the router decides on too: that one decides for both. */
    | "continued";
  selected?: string[];
  /** Candidates the strategy evaluated (receipts: "seen by"). */
  seenBy?: string[];
  /** The agent this person talks to now: the one the message speaks to, else the one they were just talking to. */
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

/** A follow-up goes to another agent than the one just spoken to only when the router is this much surer of it. */
export const NAMED_OVER_CONTINUITY = 0.3;

/**
 * From this tie-break confidence (`RoutingResult.best`) a message fits that agent better, and the agent the person
 * last talked to doesn't keep it. Gyro's Choice moves the scores by at most 0.1, so they rarely show it. Gyro gave
 * Tycho 0.83 for a routine either agent could make ("me de bom dia todo dia ás 8:30 da manha", 2026-10-31; the person
 * expected Alya); in that workspace its only picks above 0.9 that fortnight were clear in the scores too (0.99 and 1.0
 * to 0.6).
 */
export const CLEAR_CHOICE = 0.9;

/** An agent's message may bring in one more agent, only when it clearly should (ADR 0034). */
export const AGENT_CHIME_IN_SCORE = 0.75;
// An agent's message at this hop (an answer to an answer) brings in nobody; defined next to the outbox insert.
export { AGENT_CHIME_IN_MAX_HOP };

/**
 * Router for a message without mentions (job `message.posted`). Code picks
 * the candidates: active agents that are members of the channel with
 * auto-reply on. The chain only scores them; policy picks at most
 * `maxAgents` above `minScore`. An agent's message goes through it too
 * (ADR 0034): the author is never a candidate, at most one agent is picked,
 * only a clear pick (`AGENT_CHIME_IN_SCORE`), and never from an answer to an
 * answer (`AGENT_CHIME_IN_MAX_HOP`). One decision per message (unique),
 * stored with every score. A person's message is decided at once; when their
 * next one, within `quietMs`, is already here and the router decides on it
 * too (`routable`), that one decides for both (`continued`). The agent a
 * person's message speaks to (`addressee`) answers it, addressed, over who
 * spoke last, and over the agent replied to once the router picks it. One
 * that speaks to no agent in particular goes to the agent the person last
 * talked to in the last half hour, when the router picks another agent, that
 * one could do it too, and it doesn't clearly fit another agent better. A
 * person's message the policy gives to nobody goes to the agent it speaks to
 * when the step heard one, else to the best placed agent when it needs one
 * (R5). A person alone here with two or more agents gets the best placed one
 * for what is left, a greeting included (ADR 0137 §5), but a thanks or an ok.
 *
 * When no step of the chain can read a person's message, rules in code pick
 * (ADR 0074 §4): R1 a reply to an agent, R2 the only agent when the author is
 * alone with it, R3 the agent of the author's own previous exchange when the
 * message names no other person. Else nobody (`mention_needed`), stored
 * with every candidate and what failed. Nothing is retried through the outbox.
 * With no AI in the organization (`hasAi`) nothing is asked: `no_ai`. Past its platform AI for the month with no
 * small model of its own, no step is asked either: those rules, and the agent the person talks with (in a thread, the
 * last agent that spoke there), decide; else `platform_cap`.
 */
export async function routeMessage(
  deps: RouterDeps,
  input: { orgId: string; messageId: string },
  /**
   * A message the triage took out of an agent's task as someone else's (`ROUTE_RELEASED_JOB`). `except`: that agent,
   * out of the running (the lean toward the agent the person was just talking to would hand it straight back).
   * `forSomeoneElse`: only an agent the message speaks to answers it (the step's `addressee`, or an agent it names),
   * never one placed best to answer nor one a rule supplies (the one agent here, a follow-up, a step's failure, R5's "a
   * message for the agents always gets one"): it is for someone else, maybe another agent ("Bruno, vê isso").
   */
  options: { except?: readonly string[]; forSomeoneElse?: boolean } = {},
): Promise<RouteResult> {
  const started = performance.now();
  const { db } = deps;
  // A workspace on hold, suspended or being deleted asks no strategy (Gyro bills the server): nobody answers there now.
  const refusal = await standingRefusal(db, input.orgId);
  const paused = {
    runs: [],
    skipped: refusal instanceof OrgDeletingError ? "org_deleting" : "org_paused",
  } as const satisfies RouteResult;
  // Waiting for its first plan: a person's message reaches the candidates, to be kept for after it (`no_ai`).
  const waitsForPlan = (await billingHold(db, input.orgId)) === "payment";
  if (refusal && !waitsForPlan) return paused;
  const stored = await getMessage(db, input.orgId, input.messageId);
  if (!stored) return { runs: [], skipped: "message_missing" };
  // An integration app's message (ADR 0251) is routed as a person's, with the app as its author here (`app:<id>`,
  // never a user id): its own earlier messages are its talk, nobody else's are, and nobody is behind it.
  const app = stored.authorType === "app" ? appAuthorOf(stored.meta) : null;
  const message = app ? { ...stored, authorUserId: `app:${app.id}` } : stored;
  if (waitsForPlan && message.authorType !== "person") return paused;
  const byAgent = message.authorType === "agent" && message.authorAgentId !== null;
  if (message.authorType !== "person" && !byAgent && !app) return { runs: [], skipped: "not_a_person" };
  if (byAgent && SYSTEM_LINE_META.some((k) => k in message.meta)) return { runs: [], skipped: "system_line" };
  if (message.mentionedAgentIds.length > 0) return { runs: [], skipped: "has_mentions" };
  if (message.hop >= deps.policy.maxHops) return { runs: [], skipped: "hop_limit" };
  if (byAgent && message.hop >= AGENT_CHIME_IN_MAX_HOP) return { runs: [], skipped: "hop_limit" };
  const policy: RouterPolicy = byAgent
    ? {
        ...deps.policy,
        minScore: Math.max(deps.policy.minScore, AGENT_CHIME_IN_SCORE),
        maxAgents: 1,
        clearPickScore: AGENT_CHIME_IN_SCORE,
        continuityMinScore: undefined,
        singleAgentMinScore: undefined,
      }
    : deps.policy;
  // The person behind it (`authority.ts`): the author, or for an agent's message the person behind its run.
  const personId = byAgent ? await requesterOf(db, message) : app ? null : message.authorUserId;
  const [already] = await db
    .select({ id: routingDecisions.id })
    .from(routingDecisions)
    .where(eq(routingDecisions.messageId, message.id));
  if (already) return { runs: [], skipped: "already_routed" };

  const rows = await db
    .select({
      agentId: agents.id,
      handle: agents.handle,
      name: agents.name,
      role: agents.role,
      instructions: agents.instructions,
      builtin: agents.builtin,
    })
    .from(agents)
    .leftJoin(
      channelMembers,
      and(eq(channelMembers.agentId, agents.id), eq(channelMembers.channelId, message.channelId)),
    )
    .where(
      and(
        eq(agents.orgId, message.orgId),
        isNull(agents.archivedAt),
        // Held (`standing.ts`): the others answer instead.
        isNull(agents.operatorHoldAt),
        // The channel's agents that reply by themselves, and for a person's message the right hand, which is in no
        // channel (ADR 0137 amendment of 2026-11-23).
        byAgent
          ? eq(channelMembers.autoReply, true)
          : or(eq(channelMembers.autoReply, true), rightHandReaches(sql`${agents}`, sql`${message.channelId}::uuid`)),
        // Never the agent that wrote it.
        byAgent && message.authorAgentId ? ne(agents.id, message.authorAgentId) : undefined,
        // Never an agent this person can't talk to: not as a pick, not as "the last agent" of a follow-up.
        audienceSql("agents", sql`${personId}::text`, { channelId: sql`${message.channelId}::uuid` }),
      ),
    )
    // Oldest first: the last tie-break of a default pick.
    .orderBy(asc(agents.createdAt));
  let candidates: RoutingCandidate[] = rows
    .filter((r) => !options.except?.includes(r.agentId))
    .map((r) =>
      isRightHand(r)
        ? {
            agentId: r.agentId,
            handle: r.handle,
            name: r.name,
            role: r.role || RIGHT_HAND_AUTO.role,
            about: RIGHT_HAND_ROUTING_ABOUT,
            rightHand: true,
          }
        : { agentId: r.agentId, handle: r.handle, name: r.name, role: r.role, about: cutText(r.instructions, 300) },
    );
  // Out of office (ADR 0084 §12): with nothing to think with until a reset, an agent doesn't answer a message nobody
  // mentioned it in (the others do); a mention still reaches it.
  if (deps.outOfOffice && candidates.length > 0) {
    const out = await deps
      .outOfOffice(
        message.orgId,
        candidates.map((c) => c.agentId),
      )
      .catch(() => new Set<string>());
    candidates = candidates.filter((c) => !out.has(c.agentId));
  }
  // A channel with no agent of its own is people talking: the right hand answers there only when named.
  if (candidates.every((c) => c.rightHand)) candidates = [];
  if (candidates.length === 0) return waitsForPlan ? paused : { runs: [], skipped: "no_candidates" };
  // Routed to nobody without asking the strategy, and why (the receipts say it).
  const unrouted = async (
    reason: typeof NO_AI | typeof PLATFORM_CAP,
    strategy: string = NO_AI,
  ): Promise<RouteResult> => {
    const stored = await db
      .insert(routingDecisions)
      .values({
        orgId: message.orgId,
        channelId: message.channelId,
        messageId: message.id,
        strategy,
        candidates: [],
        error: reason,
      })
      .onConflictDoNothing()
      .returning({ id: routingDecisions.id });
    return stored.length > 0 ? { runs: [], selected: [], reason } : { runs: [], skipped: "already_routed" };
  };
  // No AI anywhere in the organization: nobody could answer, whatever the strategy (Gyro only scores, so it
  // never misses a key). Stored as `no_ai`, which "Responder agora" routes again once an AI is connected.
  if (waitsForPlan) return { ...(await unrouted(NO_AI, KEPT_ON_HOLD)), held: true };
  if (deps.hasAi && !(await deps.hasAi(message.orgId))) return unrouted(NO_AI);
  // Past the workspace's platform AI for the month, its own small model still picks (the chain skips Gyro). With none,
  // no step reads the message, but the rules in code still answer it (a reply to an agent, the one agent here, a
  // follow-up): they cost nothing, and the agents think on their own plans.
  const platformCapped =
    (await deps.platformCapReached?.(message.orgId)) === true &&
    !(await deps.routing?.smallModel(message.orgId).catch(() => null));
  if (platformCapped && byAgent) return unrouted(PLATFORM_CAP);
  const quietMs = byAgent ? 0 : (deps.quietMs ?? 0);
  // Decided at once, never waited on (ADR 0112): what the person adds next joins the run this starts. Only their next
  // message already here (a busy queue) decides for both.
  if (quietMs > 0 && (await continuedSoon(db, message, quietMs))) return { runs: [], skipped: "continued" };
  // What each one can reach, by name ("Sentry"): a question about an app goes to who has it. A person's own
  // connection is never named: the router's reason is read by the whole conversation.
  const [granted, connections] = await Promise.all([
    db
      .select({ agentId: agentScopes.agentId, scope: agentScopes.scope, connectionLabel: connectorConnections.label })
      .from(agentScopes)
      .leftJoin(
        connectorConnections,
        and(
          eq(connectorConnections.id, agentScopes.connectionId),
          isNull(connectorConnections.revokedAt),
          isNull(connectorConnections.ownerUserId),
        ),
      )
      .where(
        and(
          eq(agentScopes.orgId, message.orgId),
          inArray(
            agentScopes.agentId,
            candidates.map((c) => c.agentId),
          ),
        ),
      ),
    db
      .select({ label: connectorConnections.label })
      .from(connectorConnections)
      .where(
        and(
          eq(connectorConnections.orgId, message.orgId),
          isNull(connectorConnections.revokedAt),
          isNull(connectorConnections.ownerUserId),
        ),
      ),
  ]);
  const orgApps = connections.map((c) => c.label);
  for (const c of candidates) {
    c.can = summarizeGrants(
      granted.filter((g) => g.agentId === c.agentId),
      orgApps,
    );
  }

  const [channelRow] = await db
    .select({
      id: channels.id,
      name: channels.name,
      topic: channels.topic,
      kind: channels.kind,
      leadAgentId: channels.leadAgentId,
    })
    .from(channels)
    .where(and(eq(channels.id, message.channelId), eq(channels.orgId, message.orgId)));
  if (!channelRow) return { runs: [], skipped: "message_missing" };
  const { kind: channelKind, leadAgentId, ...channel } = channelRow;
  const historyOf = (where: ReturnType<typeof and>) =>
    db
      .select({
        id: messages.id,
        body: messages.body,
        userName: users.name,
        agentHandle: agents.handle,
        authorAgentId: messages.authorAgentId,
        // An app's as the router names its author (above).
        authorUserId: sql<string | null>`case when ${messages.authorType} = 'app'
          then 'app:' || (${messages.meta} -> 'app' ->> 'id') else ${messages.authorUserId} end`,
        mentionedAgentIds: messages.mentionedAgentIds,
        mentionedUserIds: messages.mentionedUserIds,
        routable,
        // Whom the router sent it to (null: it never decided on it), and whether a run it started is still at work.
        routedTo: routingDecisions.selectedAgentIds,
        routedBy: routingDecisions.strategy,
        working: sql<boolean>`exists (select 1 from ${agentRuns} r where r.org_id = ${messages.orgId}
          and r.trigger_message_id = ${messages.id} and ${inArray(sql`r.status`, [...ACTIVE_RUN_STATUSES])})`,
        threadId: messages.threadId,
        // As text, which every driver reads the same way.
        // The quote a message carries is a copy of the quoted words: none out of a confidential thread (ADR 0190).
        replyTo: sql<string | null>`case when coalesce(${messages.meta}->>'confidential', '') = 'true' then null
          else (${messages.meta}->'replyTo')::text end`,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .leftJoin(users, eq(users.id, messages.authorUserId))
      .leftJoin(agents, eq(agents.id, messages.authorAgentId))
      .leftJoin(
        routingDecisions,
        and(eq(routingDecisions.orgId, messages.orgId), eq(routingDecisions.messageId, messages.id)),
      )
      .where(and(eq(messages.orgId, message.orgId), eq(messages.channelId, message.channelId), where));
  const [history, [root], people, personal] = await Promise.all([
    historyOf(
      and(
        isNull(messages.deletedAt),
        // A notice only its agent reads (ADR 0095) is no line anyone said: it never decides who was talking.
        sql`not ${agentOnlyNoticeSql(sql`${messages.meta}`)}`,
        // A top-level message: the channel as people see it, replies under earlier messages included.
        message.threadId ? eq(messages.threadId, message.threadId) : undefined,
        ne(messages.id, message.id),
        // Only what came before this message.
        lte(messages.createdAt, message.createdAt),
      ),
    )
      .orderBy(desc(messages.createdAt))
      .limit(ROUTER_SLICE.messages),
    // A reply in a thread: the message it is under is what the thread is about, however long ago.
    message.threadId ? historyOf(and(eq(messages.id, message.threadId), isNull(messages.deletedAt))) : [],
    db
      .select({ id: users.id, name: users.name, handle: organizationMembers.handle })
      .from(organizationMembers)
      .innerJoin(users, eq(users.id, organizationMembers.userId))
      .where(eq(organizationMembers.orgId, message.orgId)),
    // A personal workspace (ADR 0159): the person mostly talks to their agents, not to other people.
    isPersonalWorkspace(db, message.orgId),
  ]);
  if (byAgent && leadAgentId && message.authorAgentId === leadAgentId) return { runs: [], skipped: "lead_spoke" };
  if (byAgent) {
    // Bringing someone in: agents that already spoke here aren't new voices.
    const spoke = new Set(
      [...history, ...(root ? [root] : [])].flatMap((m) => (m.authorAgentId ? [m.authorAgentId] : [])),
    );
    candidates = candidates.filter((c) => !spoke.has(c.agentId));
    if (candidates.length === 0) return { runs: [], skipped: "no_candidates" };
  }
  const [author] = app
    ? [{ name: app.name }]
    : message.authorUserId
      ? await db.select({ name: users.name }).from(users).where(eq(users.id, message.authorUserId))
      : message.authorAgentId
        ? await db
            .select({ name: sql<string>`'@' || ${agents.handle}` })
            .from(agents)
            .where(eq(agents.id, message.authorAgentId))
        : [];

  // The person's messages right before this one, here, each within the quiet period of the next and one the
  // router decides on itself (`routable`): decided with it, as one message (their own jobs stopped as `continued`).
  const run: typeof history = [];
  for (const m of history) {
    if (m.threadId !== message.threadId) continue;
    if (!m.authorUserId || m.authorUserId !== message.authorUserId || !m.routable) break;
    if ((run[0] ?? message).createdAt.getTime() - m.createdAt.getTime() > quietMs) break;
    run.unshift(m);
  }
  const before = history.filter((m) => !run.includes(m));
  const candidateIds = new Set(candidates.map((c) => c.agentId));
  const nameable: Nameable[] = [
    ...people.map((p) => ({ id: p.id, label: p.name, agent: false, keys: [firstWord(p.name), p.handle ?? ""] })),
    ...candidates.map(agentNameable),
  ];
  for (const m of [...history, ...(root ? [root] : [])]) {
    if (m.authorAgentId && m.agentHandle && !nameable.some((n) => n.id === m.authorAgentId))
      nameable.push({ id: m.authorAgentId, label: `@${m.agentHandle}`, agent: true, keys: [m.agentHandle] });
  }
  const namesOf = (m: { body: string; authorUserId: string | null; authorAgentId: string | null }) =>
    namesIn(m.body, nameable, m.authorUserId ?? m.authorAgentId);
  // In a channel, an agent's message that names nobody and asks nothing brings nobody in: the step is asked only about
  // one that does. A DM's other agent is who it talks to (an agents' DM carries hand-offs back).
  if (byAgent && channelKind !== "dm" && !hasQuestionMark(message.body) && namesOf(message).length === 0)
    return { runs: [], skipped: "asks_nobody" };

  // Conversation continuity: within the window, the agent that spoke last here, or the one this
  // person addressed in their previous message, is who a follow-up without a mention is for.
  const windowMs = deps.policy.continuityWindowMs ?? DEFAULT_ROUTER_POLICY.continuityWindowMs;
  // Who the person speaks to: whom this message names, else whom their messages right before it named
  // ("boa tarde walter", then "como esta hoje"). Speaking to a person, they continue no talk with an agent.
  let address = byAgent ? [] : namesOf(message);
  for (const m of byAgent ? [] : history) {
    if (address.length > 0) break;
    if (m.threadId !== message.threadId) continue;
    if (m.authorUserId !== message.authorUserId || message.createdAt.getTime() - m.createdAt.getTime() > windowMs)
      break;
    address = namesOf(m);
  }
  const namesPerson = address.some((n) => !n.agent);
  // The agents the person's message names together, as one list ("alya, tycho e lyra").
  const listed = byAgent
    ? []
    : listedAgents(
        message.body,
        nameable.filter((n) => n.agent && candidateIds.has(n.id)),
      );
  const toPerson = namesPerson && !address.some((n) => n.agent);
  const continues = !byAgent && !toPerson;
  const recent = before.filter((m) => message.createdAt.getTime() - m.createdAt.getTime() <= windowMs);
  // Continuity is a person's: an agent's message has none. The agent this person last talked to: the agent
  // whose message is right before this one ("did you check?" is for whoever just spoke), else the one they
  // addressed in their previous message, else the first agent that answered it, else whoever spoke last here.
  const justSpoke = continues ? recent[0]?.authorAgentId : null;
  const previous = byAgent ? undefined : recent.find((m) => m.authorUserId && m.authorUserId === message.authorUserId);
  // From the author's own previous message (they addressed the agent, or it answered them): the only
  // continuity rule R3 trusts, since "whoever spoke last" may have been talking to someone else.
  let fromOwn: string | null = null;
  if (previous) {
    const addressed = previous.mentionedAgentIds.filter((id) => candidateIds.has(id));
    if (addressed.length === 1) fromOwn = addressed[0] ?? null;
    else {
      // Its answers come after it, where it was asked.
      const first = recent
        .filter((m) => m.createdAt > previous.createdAt && m.authorAgentId && candidateIds.has(m.authorAgentId))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
      fromOwn = first?.authorAgentId ?? null;
    }
  }
  let continuityAgentId: string | null = !continues
    ? null
    : justSpoke && candidateIds.has(justSpoke)
      ? justSpoke
      : fromOwn;
  if (!continuityAgentId && continues) {
    continuityAgentId = recent.find((m) => m.authorAgentId && candidateIds.has(m.authorAgentId))?.authorAgentId ?? null;
  }
  // A person's quote reply to an agent's message is for that agent (like a follow-up, whatever its length),
  // also when more of their messages came right after it.
  const quotedAgentOf = (replyTo: unknown) => {
    const author = (replyTo as { author?: { type?: unknown; id?: unknown } } | undefined)?.author;
    return author?.type === "agent" && typeof author.id === "string" && candidateIds.has(author.id) ? author.id : null;
  };
  const quotedAgentId = byAgent
    ? null
    : ([message.meta.replyTo, ...run.map((m) => replyOf(m.replyTo)).reverse()].map(quotedAgentOf).find(Boolean) ??
      null);
  // A reply under an agent's message (in its thread) is for that agent the same way, while no other agent
  // has spoken there ("nos nao subimos isso" under Tycho's routine report an hour later, 2026-10-23).
  const rootAgentId =
    !byAgent &&
    root?.authorAgentId &&
    candidateIds.has(root.authorAgentId) &&
    !history.some((m) => m.authorAgentId && m.authorAgentId !== root.authorAgentId)
      ? root.authorAgentId
      : null;
  // An agent's question to this person (its latest message in this conversation mentions them and asks something),
  // recent, with nobody else speaking since: what they write next answers it, so it goes to that agent like a reply,
  // whatever the scores. A short "pode sim" reads like an ok and would reach nobody.
  const conversation = [...history.filter((m) => m.threadId === message.threadId), ...(root ? [root] : [])];
  const lastOther = byAgent ? undefined : conversation.find((m) => m.authorUserId !== message.authorUserId);
  const askedAgentId =
    lastOther?.authorAgentId &&
    candidateIds.has(lastOther.authorAgentId) &&
    message.authorUserId &&
    lastOther.mentionedUserIds.includes(message.authorUserId) &&
    hasQuestionMark(lastOther.body) &&
    message.createdAt.getTime() - lastOther.createdAt.getTime() <= ASKED_REPLY_WINDOW_MS
      ? lastOther.authorAgentId
      : null;
  // A message that @mentions people (and no agent) is for them: no reply rule gives it to an agent. Only an answer to
  // an agent's own question to this person still goes to it, and not one that is nothing but the mentions.
  const mentionsPeople = !byAgent && [...run, message].some((m) => m.mentionedUserIds.length > 0);
  const onlyMentions =
    mentionsPeople &&
    !/[\p{L}\p{N}]/u.test([...run.map((m) => m.body), message.body].join(" ").replace(/@[\w.-]+/g, ""));
  const answersAgent = onlyMentions ? null : askedAgentId;
  const forPeople = mentionsPeople && !answersAgent;
  const repliedAgentId = mentionsPeople ? answersAgent : (quotedAgentId ?? rootAgentId ?? askedAgentId);
  if (repliedAgentId) continuityAgentId = repliedAgentId;
  const continuityHandle = candidates.find((c) => c.agentId === continuityAgentId)?.handle ?? null;
  // No other person here (R2 asks it): read once, and only when it needs it.
  let alone: Promise<boolean> | undefined;
  const aloneHere = () => {
    alone ??= aloneInChannel(db, message);
    return alone;
  };
  // The agent this person last talked to in this conversation (the channel's main timeline, or this thread with
  // the message it is under: another thread is another conversation), among two or more agents, not in a reply to
  // an agent and not when they speak to a person: the one agent their latest message to an agent went to, within
  // what the router reads (`ROUTER_SLICE`: 30 minutes, 12 messages). It went to whom it @mentioned, else to the
  // agent the router sent it to once that agent answered or while it is still at work on it (one that passed or
  // failed was never talked to: the message went to no agent, like a "valeu"), else, never routed, to the first
  // agent that answered it. One decided with their next message (`continued`) went where that one did; one the
  // router hasn't decided on yet, still unanswered, leaves it unknown. Read newest first, so no other agent was
  // addressed since; one that went to several agents is no one's. Within continuity's window it is the agent they
  // are just talking to, or none: another agent that spoke since keeps today's follow-ups. None either when they
  // name another agent ("tycho me de bom dia…"), also when the step isn't sure the message speaks to it.
  let lastTalkedTo: string | null = null;
  if (continues && !namesPerson && !repliedAgentId && candidates.length >= 2) {
    const spoke = new Set<string>();
    let answeredBy: string | null = null;
    let next: (typeof history)[number] | undefined;
    for (const m of [...before, ...(root ? [root] : [])]) {
      if (message.createdAt.getTime() - m.createdAt.getTime() > ROUTER_SLICE.maxAgeMs) break;
      if (m !== root && m.threadId !== message.threadId) continue;
      const after = next;
      next = m;
      if (m.authorAgentId) {
        spoke.add(m.authorAgentId);
        answeredBy = m.authorAgentId;
      }
      if (m.authorUserId !== message.authorUserId) continue;
      // `continuedSoon`'s test: the next message here is theirs, one the router decides on, within `quietMs`.
      const continued =
        m.routable &&
        after?.authorUserId === m.authorUserId &&
        after.routable &&
        after.threadId === m.threadId &&
        after.createdAt.getTime() - m.createdAt.getTime() <= quietMs;
      if (m.routable && m.routedTo === null && !continued && !answeredBy) break;
      // A default pick (R5) is no talk, or one bad pick would pull every later message to that agent. Nor is one a
      // coordinator took (ADR 0093, before ADR 0137).
      const routedTo =
        m.routedBy === "rule:coordinator" || m.routedBy === DEFAULT_STRATEGY || m.routedBy === ALONE_STRATEGY
          ? []
          : m.routedTo;
      const routed = routedTo?.length === 1 ? routedTo.filter((id) => m.working || spoke.has(id)) : routedTo;
      const to =
        m.mentionedAgentIds.length > 0
          ? m.mentionedAgentIds
          : (routed ?? (answeredBy && !continued ? [answeredBy] : []));
      if (to.length === 0) continue;
      const [only] = to;
      lastTalkedTo = to.length === 1 && only && candidateIds.has(only) ? only : null;
      break;
    }
    if (
      (continuityAgentId !== null && continuityAgentId !== lastTalkedTo) ||
      address.some((n) => n.agent && n.id !== lastTalkedTo)
    )
      lastTalkedTo = null;
  }
  // The channel's own agents: the right hand is never its only agent, nor a rule's default pick.
  const members = candidates.filter((c) => !c.rightHand);
  // R2: a person alone in the channel with its one agent.
  const onlyAgentId =
    !byAgent && !options.forSomeoneElse && members.length === 1 && (await aloneHere())
      ? (members[0]?.agentId ?? null)
      : null;

  const lineOf = (m: (typeof history)[number]): RoutingLine => {
    const names = namesOf(m).map((n) => n.label);
    return {
      author: m.agentHandle ? `@${m.agentHandle}` : (m.userName ?? "someone"),
      body: `${quotedLine({ replyTo: replyOf(m.replyTo) })}${m.body}`,
      ...(names.length > 0 ? { names } : {}),
    };
  };
  // What it decides on, one line per message, and everyone those name. Of the `ROUTER_MESSAGE_CHARS` a step
  // reads, the message takes what it needs; the lines before it, cut like the slice's, fill the rest, newest
  // first, a line break each.
  const ownLine = {
    body: `${isConfidential(message.meta) ? "" : quotedLine(message.meta)}${message.body}`,
    names: namesOf(message).map((n) => n.label),
  };
  const runLines = run.map(lineOf);
  const saidNames = [...new Set([...runLines, ownLine].flatMap((l) => l.names ?? []))];
  const said = [...sliced(null, runLines, ROUTER_MESSAGE_CHARS - ownLine.body.length - runLines.length), ownLine];

  // R5 (ADR 0074, "A message for the agents always gets one"): what shows that people talk among themselves.
  const lastBefore = before.find((m) => m.threadId === message.threadId);
  const quotedAuthor = (message.meta.replyTo as ReplyRef | undefined)?.author;
  const otherPerson = (userId: string | null | undefined) => !!userId && userId !== message.authorUserId;
  const peopleTalking =
    toPerson ||
    (quotedAuthor?.type === "person" && otherPerson(quotedAuthor.id)) ||
    (otherPerson(root?.authorUserId) && !history.some((m) => m.authorAgentId)) ||
    (otherPerson(lastBefore?.authorUserId) &&
      message.createdAt.getTime() - (lastBefore?.createdAt.getTime() ?? 0) <= PEOPLE_WINDOW_MS);
  const saidText = [...run.map((m) => m.body), message.body].join(" ").trim();
  // "valeu", "ok", "👍", "ありがとうございます": a few words, no question, little need. No word list, so it holds in
  // any language.
  const isAck = (needsAgent: number) =>
    !hasQuestionMark(saidText) && wordCount(saidText) <= ACK_MAX_WORDS && needsAgent < DEFAULT_NEED;
  const justSpokeId = justSpoke && candidateIds.has(justSpoke) ? justSpoke : null;
  const talkingWith = repliedAgentId ?? lastTalkedTo ?? justSpokeId;
  // The best placed agent: the step's tie-break, else the top score, then whoever spoke here last, then the oldest.
  const bestPlaced = (scoreOf: (agentId: string) => number, best?: RoutingResult["best"]) => {
    if (best && members.some((c) => c.agentId === best.agentId)) return best.agentId;
    const spokeAt = (agentId: string) => {
      const i = history.findIndex((m) => m.authorAgentId === agentId);
      return i < 0 ? history.length : i;
    };
    return [...members].sort(
      (a, b) => scoreOf(b.agentId) - scoreOf(a.agentId) || spokeAt(a.agentId) - spokeAt(b.agentId),
    )[0]?.agentId;
  };
  const defaultCapReached = async () => {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(routingDecisions)
      .where(
        and(
          eq(routingDecisions.orgId, message.orgId),
          eq(routingDecisions.channelId, message.channelId),
          gt(routingDecisions.createdAt, new Date(Date.now() - 60 * 60_000)),
          // A coordinator's default (ADR 0093, before ADR 0137) within the hour still counts.
          sql`(${inArray(routingDecisions.strategy, [DEFAULT_STRATEGY, ALONE_STRATEGY])} or ${routingDecisions.reason} like 'coordinator; default%')`,
        ),
      );
    return (row?.n ?? 0) >= DEFAULT_PICKS_PER_HOUR;
  };
  // The agent that answered this person's own previous message in this conversation (the one
  // they mentioned there, else the first to answer it), when only agents spoke since. Never one whose last words
  // asked them something: an "ok" there is an answer, not thanks. A quote or a thread reply to an agent never gets
  // here: the reply rule already gives that agent a run, which may pass.
  const thankedAgent = () => {
    const here = [
      ...recent.filter((m) => m.threadId === message.threadId),
      ...(root && message.createdAt.getTime() - root.createdAt.getTime() <= windowMs ? [root] : []),
    ];
    const theirs = here.findIndex((m) => m.authorUserId === message.authorUserId);
    if (theirs < 1) return null;
    const since = here.slice(0, theirs);
    const mentioned = here[theirs]?.mentionedAgentIds.filter((id) => candidateIds.has(id)) ?? [];
    const agentId = mentioned.length === 1 ? mentioned[0] : here[theirs - 1]?.authorAgentId;
    if (!agentId || !candidateIds.has(agentId) || !since.every((m) => m.authorAgentId)) return null;
    if (!since.some((m) => m.authorAgentId === agentId)) return null;
    const said = [...history, ...(root ? [root] : [])].find(
      (m) => m.authorAgentId === agentId && (m === root || m.threadId === message.threadId),
    );
    return hasQuestionMark(said?.body.trim().split("\n").at(-1) ?? "") ? null : agentId;
  };
  // A social message nobody answers (a greeting, goodnight, thanks, an ok) gets one agent's reaction, the emoji the
  // step chose (`social`), else `socialReaction`'s. Who reacts: the agent it speaks to, else the one that just answered
  // this person here, else, for a congratulation to the room, the agent they talk with, else the best placed agent. A
  // greeting to the room gets none, and thanks, an ok or affection are always for someone, so nobody then. Only one
  // every `SOCIAL_REACTION_WINDOW_MS` per person here, besides a thanks, an ok or a congratulation for one agent. Never
  // between people, never on an agent's message.
  const socialOf = (decided: RoutingResult | null) => {
    const emoji = decided?.social ? (decided.social.react ? decided.social.emoji : "") : socialReaction(saidText);
    return emoji ? normalizeReaction(emoji) : "";
  };
  // An agent's social reaction on this person's messages here lately: one is warm, one on every message is noise.
  const reactedLately = async () => {
    const since = new Date(Date.now() - SOCIAL_REACTION_WINDOW_MS);
    const [row] = await db
      .select({ one: sql<number>`1` })
      .from(messageReactions)
      .innerJoin(messages, and(eq(messages.orgId, messageReactions.orgId), eq(messages.id, messageReactions.messageId)))
      .where(
        and(
          eq(messageReactions.orgId, message.orgId),
          sql`${messageReactions.agentId} is not null`,
          gt(messageReactions.createdAt, since),
          inArray(messageReactions.reaction, socialReactionValues()),
          eq(messages.channelId, message.channelId),
          eq(messages.authorUserId, message.authorUserId ?? ""),
          gt(messages.createdAt, since),
        ),
      )
      .limit(1);
    return row !== undefined;
  };
  const reactToSocial = async (
    decided: RoutingResult | null,
    /** The agent a rule held back for a social message: the one it was for reacts. */
    heldFor: string | null = null,
  ): Promise<RouteResult["reacted"]> => {
    if (byAgent || toPerson || peopleTalking) return undefined;
    const reaction = socialOf(decided);
    if (!isValidReaction(reaction)) return undefined;
    const named = address.filter((n) => n.agent && candidateIds.has(n.id));
    const toRoom = !FOR_SOMEONE.has(reaction) && !GREETINGS.has(bareEmoji(reaction));
    const forOne =
      (decided?.addressee && candidateIds.has(decided.addressee) ? decided.addressee : null) ??
      (named.length === 1 ? named[0]?.id : null) ??
      thankedAgent() ??
      heldFor;
    const agentId =
      forOne ??
      (toRoom
        ? ((talkingWith && candidateIds.has(talkingWith) ? talkingWith : null) ??
          bestPlaced(
            (id) => Math.max(0, ...(decided?.agents ?? []).filter((a) => a.agentId === id).map((a) => a.score)),
            decided?.best,
          ))
        : null);
    if (!agentId) return undefined;
    if (!(forOne && MEANINGFUL.has(bareEmoji(reaction))) && (await reactedLately())) return undefined;
    // Cosmetic: a reaction that fails never fails the routing.
    return addAgentReaction(
      db,
      { orgId: message.orgId, agentId, messageId: message.id, reaction },
      deps.pubsub,
      // The person sees the reaction live on their own message; an inbox line about it is noise.
      { notify: false },
    ).then(
      () => ({ agentId, reaction }),
      () => undefined,
    );
  };
  // The hour's cap held a default pick back: what the cap answered where a pick below asked it.
  let capped = false;
  const underDefaultCap = async () => {
    capped = await defaultCapReached();
    return !capped;
  };
  // Which default tier picked (R5): the agent the person talks with, the best placed agent; or the best placed
  // agent for a person alone with the team.
  let fallback: "talk" | "best" | "alone" | null = null;
  // A default pick the agent may pass on: one the router could not read, or an ack said alone with the team.
  let mayPass = false;

  let result: RoutingResult | null = null;
  let failures: string[] = [];
  try {
    if (platformCapped) throw new RouterSkip(PLATFORM_CAP);
    result = await deps.strategy.decide({
      orgId: message.orgId,
      channel,
      message: {
        id: message.id,
        author: author?.name ?? "someone",
        body: said.map((l) => l.body).join("\n"),
        ...(saidNames.length > 0 ? { names: saidNames } : {}),
      },
      thread: sliced(
        root ? lineOf(root) : null,
        before
          .filter((m) => message.createdAt.getTime() - m.createdAt.getTime() <= ROUTER_SLICE.maxAgeMs)
          .reverse()
          .map(lineOf),
      ),
      candidates,
      continuityHandle,
      aloneWith: onlyAgentId ? (members[0]?.handle ?? null) : null,
      authorUserId: byAgent ? null : message.authorUserId,
      ruleDecides: repliedAgentId !== null || onlyAgentId !== null,
      personal,
    });
    failures = result.failures ?? [];
  } catch (error) {
    failures =
      error instanceof RouterChainEnd
        ? error.failures
        : error instanceof RouterSkip
          ? []
          : [`${deps.strategy.name}: ${error instanceof Error ? error.message : String(error)}`];
  }
  // Nothing could read it: rules in code, for a person's message only.
  if (!result && !byAgent) {
    // With no step to read it (the month's platform AI used up), a message with words in a conversation with an agent
    // goes on with it: the agent the person talks with, else in a thread the last agent that spoke there.
    const goesOn =
      platformCapped && !namesPerson && !peopleTalking && !options.forSomeoneElse && /[\p{L}\p{N}]/u.test(saidText)
        ? (talkingWith ??
          (message.threadId
            ? (conversation.find((m) => m.authorAgentId && candidateIds.has(m.authorAgentId))?.authorAgentId ?? null)
            : null))
        : null;
    const rule: { rule: Extract<DecidedBy, { step: "rule" }>["rule"]; agentId: string } | null = repliedAgentId
      ? { rule: "reply", agentId: repliedAgentId }
      : onlyAgentId
        ? { rule: "only_agent", agentId: onlyAgentId }
        : fromOwn && !namesPerson && !options.forSomeoneElse
          ? { rule: "follow_up", agentId: fromOwn }
          : goesOn
            ? { rule: "follow_up", agentId: goesOn }
            : null;
    if (rule) {
      result = {
        agents: [{ agentId: rule.agentId, score: 1 }],
        needsAgent: 1,
        strategy: `rule:${rule.rule}`,
        decidedBy: { step: "rule", rule: rule.rule },
      };
    } else if (
      failures.length > 0 &&
      !options.forSomeoneElse &&
      !peopleTalking &&
      !isAck(0) &&
      !(await defaultCapReached())
    ) {
      // A router failure is never silence (R5): the agent they talk with, else the best placed. Not when no step
      // could even try (no key, no sign-in): that stays `mention_needed`, or every message would wake one.
      const agentId = talkingWith ?? bestPlaced(() => 0);
      if (agentId) {
        fallback = talkingWith ? "talk" : "best";
        mayPass = true;
        result = {
          agents: [{ agentId, score: 1 }],
          needsAgent: 1,
          strategy: DEFAULT_STRATEGY,
          decidedBy: { step: "rule", rule: "default" },
        };
      }
    }
  }
  const error = failures.length > 0 ? failures.join("; ").slice(0, 500) : null;
  if (!result && platformCapped) return unrouted(PLATFORM_CAP);
  if (!result) {
    // Stored with every candidate, so the receipt and its reason survive a reload.
    const stored = await db
      .insert(routingDecisions)
      .values({
        orgId: message.orgId,
        channelId: message.channelId,
        messageId: message.id,
        strategy: "none",
        candidates: members.map((c) => ({ agentId: c.agentId, score: 0 })),
        selectedAgentIds: [],
        error,
      })
      .onConflictDoNothing()
      .returning({ id: routingDecisions.id });
    if (stored.length === 0) return { runs: [], skipped: "already_routed" };
    const reacted = await reactToSocial(null);
    return {
      runs: [],
      selected: [],
      ...(reacted ? { reacted } : {}),
      seenBy: members.map((c) => c.agentId),
      reason: MENTION_NEEDED,
    };
  }
  const decided = result;
  const addressee = !byAgent && decided.addressee && candidateIds.has(decided.addressee) ? decided.addressee : null;

  // The router's own pick; when it picks several agents, the message speaks to several. For someone else: only the
  // agent it speaks to, if any.
  const spokenTo = addressee ?? address.find((n) => n.agent && candidateIds.has(n.id))?.id ?? null;
  // Naming several agents as one list and no person ("alya, tycho e lyra, vocês estão aí?") speaks to each of them, unless
  // the step heard it speak to one. Named apart ("alya pergunta pro tycho…") it speaks to one (`SPOKEN_TO`).
  const namedAll = !options.forSomeoneElse && !addressee && !namesPerson && listed.length >= 2;
  // The channel's one agent spoke here within continuity's window: a short follow-up ("e o relatório?") is for it, whatever
  // the need score says. An ok or a thanks still gets its reaction (`heldBack`).
  const [sole] = members.length === 1 ? members : [];
  const soleFollowUp =
    !byAgent &&
    !options.forSomeoneElse &&
    sole !== undefined &&
    !namesPerson &&
    !peopleTalking &&
    recent.some((m) => m.authorAgentId === sole.agentId && m.threadId === message.threadId) &&
    isShortFollowUp(saidText);
  const selectedByPolicy = options.forSomeoneElse
    ? spokenTo
      ? [spokenTo]
      : []
    : namedAll
      ? listed.slice(0, policy.maxAgents)
      : selectAgents(candidates, decided, policy, { continuityAgentId: addressee ?? continuityAgentId });
  const picked = soleFollowUp && selectedByPolicy.length === 0 ? [sole.agentId] : selectedByPolicy;
  const scoreOf = (agentId: string | null) =>
    Math.max(0, ...decided.agents.filter((a) => a.agentId === agentId).map((a) => a.score));
  const clearPickScore = policy.clearPickScore ?? DEFAULT_ROUTER_POLICY.clearPickScore;
  // Speaking to no agent in particular, a message the router gives another agent is for the agent this person last
  // talked to when that one could do it too: it clears its own bar (`minScore`, no lower) and, on its own, the need
  // check; unless the message clearly fits another agent better, by the step's tie-break (`CLEAR_CHOICE`) or by the
  // scores (`clearlyAnother`). "me de bom dia todo dia ás 8:30 da manha", 23 minutes after a talk with Alya, went to
  // Tycho on 0.63 to her 0.55 (2026-10-31). It only settles which of the agents that could answers: a message the
  // router gives that agent already, or gives nobody, stays as it is (it may pass).
  const resumes =
    !addressee &&
    lastTalkedTo !== null &&
    picked.length === 1 &&
    picked[0] !== lastTalkedTo &&
    scoreOf(lastTalkedTo) >= policy.minScore &&
    ((decided.needsAgent ?? 1) >= policy.minScore || scoreOf(lastTalkedTo) >= clearPickScore) &&
    !(decided.best && decided.best.agentId !== lastTalkedTo && decided.best.confidence >= CLEAR_CHOICE);
  // The agent the message speaks to, when a step is sure of one, is who the person talks to now: over who spoke
  // last ("alya, pergunta pro tycho…" right after Tycho spoke, 2026-10-31), and over the agent whose message they
  // replied to once it clears its own bar: a reply that only hands over ("isso é com a alya") stays with the
  // agent replied to.
  const talkingTo =
    addressee && (repliedAgentId === null || picked.includes(addressee))
      ? addressee
      : resumes
        ? lastTalkedTo
        : continuityAgentId;
  // A short follow-up without a mention ("and now?"), or a reply to an agent (quote or thread), goes only to the agent
  // the person is talking to, unless the router heard it as for several agents, or (not replying) clearly
  // for another one ("tem sim alya, tenta dnv" right after Tycho spoke: a name beats who spoke last). So does a
  // message the router heard speak to the agent it picked: that agent was addressed. So does one for the agent they
  // last talked to (`resumes`), whatever its length.
  // A short message the router heard as for nobody stays with people ("boa noite walter" right after
  // Alya spoke, 2026-10-19: Alya reacted to a greeting meant for a person).
  const clearlyAnother =
    repliedAgentId === null &&
    picked.some(
      (id) =>
        id !== talkingTo && scoreOf(id) >= clearPickScore && scoreOf(id) >= scoreOf(talkingTo) + NAMED_OVER_CONTINUITY,
    );
  // The failure fallback already chose, as a run that may pass: no follow-up marks it or switches its agent.
  const followUp =
    fallback === null &&
    !options.forSomeoneElse &&
    talkingTo !== null &&
    (repliedAgentId !== null ||
      (talkingTo === addressee && picked.includes(talkingTo)) ||
      resumes ||
      (isShortFollowUp([...run.map((m) => m.body), message.body].join(" ")) && picked.length > 0)) &&
    picked.length < 2 &&
    !clearlyAnother;
  // Another agent already answered this in the thread: don't pile on with a second answer. Not when the
  // person asks the agent they are talking to again ("e qual o intervalo dessa sua rotina?" right after
  // Tycho mentioned it, 2026-10-19): its own earlier answer is no reason for silence.
  const duplicate =
    !followUp &&
    !namedAll &&
    !(talkingTo !== null && picked.includes(talkingTo)) &&
    (decided.alreadyAnswered ?? 0) >= ALREADY_ANSWERED_THRESHOLD;
  const pick = followUp && talkingTo ? [talkingTo] : duplicate ? [] : picked;
  // A rule never answers for the step: an ok, a thanks or an "I'll wait" (the step's `social`, else `isAck`) gets the
  // agent's reaction, not a run, and a follow-up the step needs no agent for (`NO_AGENT_NEED`) gets nobody. Not when
  // the agent's last words here asked something, nor for an answer to its question to this person: those are answers.
  const [only] = pick.length === 1 ? pick : [];
  const askedHere = (agentId: string) =>
    hasQuestionMark(
      conversation
        .find((m) => m.authorAgentId === agentId)
        ?.body.trim()
        .split("\n")
        .at(-1) ?? "",
    );
  const social = decided.social ? decided.social.react : isAck(decided.needsAgent ?? 0);
  const heldBack =
    !byAgent &&
    !answersAgent &&
    (namedAll
      ? social
      : only !== undefined &&
        !askedHere(only) &&
        (social || (followUp && !picked.includes(only) && (decided.needsAgent ?? 1) < NO_AGENT_NEED)));
  const selected = forPeople || heldBack ? [] : pick;
  // R5 (ADR 0074, "A message for the agents always gets one"): a person's message the policy gave nobody, that
  // is for the agents, gets one: never one for a person, one already answered, or an ack ("valeu"). The agent it
  // speaks to, as the step's own pick. Else, unless people talk among themselves: the agent they talk with, the
  // best placed agent, at most `DEFAULT_PICKS_PER_HOUR` a channel. Alone with several agents, what is left after
  // this goes to the best placed one too (`ALONE_STRATEGY`, below).
  const needs = decided.needsAgent ?? 0;
  let chosen = selected;
  // Alone with the channel's one agent (R2), the strategy decided knowing it (`aloneWith`): its nobody stands.
  const ack = isAck(needs);
  if (
    !byAgent &&
    !onlyAgentId &&
    !options.forSomeoneElse &&
    selected.length === 0 &&
    !duplicate &&
    !toPerson &&
    !heldBack &&
    // "valeu" after an answer wakes nobody: it costs a run for nothing.
    !ack
  ) {
    if (addressee) chosen = [addressee];
    else if (
      // Said to every agent ("vocês viram…?"), or needing one as much as a pick does, it is for them even right
      // after a colleague spoke.
      ((decided.forEveryone ?? 0) >= FOR_EVERYONE_THRESHOLD ||
        needs >= needGateOf(policy, members.length === 1) ||
        // Talking with an agent is no reason on its own: "vou almoçar agora, volto em uma hora" 15 minutes after a
        // talk needs nobody. A question, or some need, is for the agent ("Entenderam?").
        (!peopleTalking && ((talkingWith !== null && hasQuestionMark(saidText)) || needs >= DEFAULT_NEED))) &&
      (await underDefaultCap())
    ) {
      const agentId = talkingWith ?? bestPlaced(scoreOf, decided.best);
      if (agentId) {
        fallback = talkingWith ? "talk" : "best";
        chosen = [agentId];
      }
    }
  }
  // Alone here with two or more agents (ADR 0137 §5), what nobody took still gets one: a greeting or small talk
  // goes to the best placed agent, in a run it may pass on. Not what the step heard as a thanks, an ok or affection
  // (an agent's reaction answers those), nor a few words right after an agent answered this person's own message
  // ("valeu": it closes that exchange), one already answered, a reply in another person's thread, or past the
  // hour's default picks.
  if (
    chosen.length === 0 &&
    !byAgent &&
    !onlyAgentId &&
    !options.forSomeoneElse &&
    !duplicate &&
    !peopleTalking &&
    !otherPerson(root?.authorUserId) &&
    !FOR_SOMEONE.has(socialOf(decided)) &&
    !(ack && thankedAgent()) &&
    (await aloneHere()) &&
    (await underDefaultCap())
  ) {
    const agentId = bestPlaced(scoreOf, decided.best);
    if (agentId) {
      fallback = "alone";
      chosen = [agentId];
    }
  }
  // The channel's responsible agent (ADR 0095, addendum of 2026-11-23) takes what a person says to the room: a
  // message the policy gave several agents without listing them by name gets its one answer, and a default pick is
  // its, not the best placed one's. What speaks to another agent, replies to it, follows a talk with it or clearly
  // fits it keeps its pick, and so does the room while the lead is at work here: the message would wait for its turn.
  const leadId =
    !byAgent && !options.forSomeoneElse && leadAgentId && candidateIds.has(leadAgentId) ? leadAgentId : null;
  const other = (id: string | null | undefined) => Boolean(id) && id !== leadId;
  let led = false;
  if (
    leadId &&
    !other(spokenTo) &&
    !other(repliedAgentId) &&
    ((chosen.length >= 2 && !namedAll) ||
      ((fallback === "best" || (fallback === "alone" && !other(talkingWith))) &&
        chosen[0] !== leadId &&
        !(decided.best && other(decided.best.agentId) && decided.best.confidence >= CLEAR_CHOICE))) &&
    !(await leadAtWork(db, message, leadId))
  ) {
    chosen = [leadId];
    led = true;
  }
  // The step's own pick of the lead alone, for what was said to the room (not to it by name, not a reply to it, not a
  // follow-up of a talk with it), is its turn as the lead too: it answers for the team, with the agents of the
  // channel, instead of passing on a question its colleagues know or bringing in agents from elsewhere.
  if (
    leadId &&
    !led &&
    chosen.length === 1 &&
    chosen[0] === leadId &&
    spokenTo !== leadId &&
    repliedAgentId !== leadId &&
    !followUp
  )
    led = true;
  // Who read it, as the receipts show it: the channel's agents, and the right hand only when it answers.
  const seen = candidates.filter((c) => !c.rightHand || chosen.includes(c.agentId));
  const stepName = decided.strategy ?? deps.strategy.name;
  const strategy = fallback === "alone" ? ALONE_STRATEGY : fallback ? DEFAULT_STRATEGY : stepName;
  const decidedBy: DecidedBy | undefined = fallback
    ? { step: "rule", rule: fallback === "alone" ? "alone" : "default" }
    : decided.decidedBy;
  // Code's markers first: `reply-policy.ts` reads a leading "follow-up" as "addressed", and a step's own
  // words come only after its name, so no model can write a marker.
  const words = decided.reason ? `${decided.decidedBy?.step ?? stepName}: ${decided.reason}` : null;
  const runs = await db.transaction(async (tx) => {
    const [decision] = await tx
      .insert(routingDecisions)
      .values({
        orgId: message.orgId,
        channelId: message.channelId,
        messageId: message.id,
        strategy,
        candidates: seen.map((c) => ({
          agentId: c.agentId,
          score: decided.agents.find((a) => a.agentId === c.agentId)?.score ?? 0,
        })),
        needsAgentScore: decided.needsAgent ?? null,
        selectedAgentIds: chosen,
        reason:
          [
            // First, like FOLLOW_UP: `reply-policy.ts` reads a leading LEAD as the lead's turn (`routedToLead`).
            led ? LEAD : null,
            (followUp && selected.length > 0) || (fallback === "talk" && !mayPass) ? FOLLOW_UP : null,
            fallback === "alone" ? "alone" : fallback ? "default" : null,
            fallback === "talk" ? "talking to" : fallback && !led ? "best" : null,
            followUp && resumes && selected.length > 0 ? "last talked to" : null,
            duplicate ? "already answered by another agent" : null,
            forPeople ? "for people" : heldBack ? "held back" : null,
            // Why nobody got it when no marker above says: the need score decided, or the hour's cap did.
            chosen.length === 0 &&
            !duplicate &&
            !forPeople &&
            !heldBack &&
            decided.needsAgent !== undefined &&
            decided.needsAgent < needGateOf(policy, members.length === 1)
              ? UNDER_NEED_GATE
              : null,
            chosen.length === 0 && capped ? DEFAULT_CAP : null,
            words,
          ]
            .filter(Boolean)
            .join("; ")
            .slice(0, 1000) || null,
        usageRecordId: decided.usageRecordId ?? null,
        error,
      })
      .onConflictDoNothing()
      .returning({ id: routingDecisions.id });
    if (!decision) return null; // another worker routed it first
    return createAgentRuns(tx, message, chosen, "router", {
      joinChannelRun: message.authorType === "person",
      routerMs: performance.now() - started,
    });
  });
  if (!runs) return { runs: [], skipped: "already_routed" };
  void wakeForRuns(
    db,
    input.orgId,
    runs.map((r) => r.agentId),
  );
  const reacted = chosen.length === 0 ? await reactToSocial(decided, heldBack ? (only ?? null) : null) : undefined;
  return {
    runs,
    selected: chosen,
    ...(reacted ? { reacted } : {}),
    seenBy: seen.map((c) => c.agentId),
    continuityAgentId: talkingTo,
    ...(decidedBy ? { decidedBy } : {}),
  };
}

/**
 * The channel's responsible agent has a run working in this channel (not a routine's): a room message given to it
 * would wait for that turn to end, so the room keeps its own pick meanwhile. One still queued reads it when it starts.
 */
async function leadAtWork(db: Database, message: Pick<Message, "orgId" | "channelId">, leadId: string) {
  const [busy] = await db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.orgId, message.orgId),
        eq(agentRuns.agentId, leadId),
        eq(agentRuns.channelId, message.channelId),
        eq(agentRuns.status, "running"),
        eq(agentRuns.background, false),
      ),
    )
    .limit(1);
  return Boolean(busy);
}

/** The marker a decision's `reason` starts with when the router kept the person with the agent they talk to. */
export const FOLLOW_UP = "follow-up";

/** Nobody got the message, for no reason another marker gives, and its need-any-agent score is under the gate (`needGateOf`). */
export const UNDER_NEED_GATE = "under need gate";
/** Nobody got the message: the default pick it would have had was past the hour's cap (`DEFAULT_PICKS_PER_HOUR`). */
export const DEFAULT_CAP = "default cap";

/** A default pick's `strategy` (R5). Decisions before ADR 0137 may also read `rule:coordinator` (reason `coordinator; default`). */
export const DEFAULT_STRATEGY = "rule:default";

/** The pick for a person alone with two or more agents that nobody took (ADR 0137 §5); it shares the default's cap. */
export const ALONE_STRATEGY = "rule:alone";

/**
 * Meta of an agent's line the server wrote rather than the agent said: an approval or action card, a question or
 * secret card, a line from a code (`bodyCode`), a notice, a work's status line and closing report, a stopped or cut
 * run's line. Another agent chiming in on one only adds noise (ADR 0034).
 */
export const SYSTEM_LINE_META = [
  "approvalId",
  "actionCard",
  "questionId",
  "secretRequestId",
  "bodyCode",
  "notice",
  "noAi",
  "sayNow",
  "workUpdate",
  "workEnd",
  "brainUnavailable",
  "brainInterrupted",
  "canceled",
  "interrupted",
] as const;

/** The social reactions that answer someone (thanks, an ok, affection), never the room. */
const FOR_SOMEONE: ReadonlySet<string> = new Set(["+1", "🙏", "❤️", "❤"]);
/** A hello, good morning or good night: to the room it gets no reaction, only when it speaks to an agent. */
const GREETINGS: ReadonlySet<string> = new Set(["👋", "☀", "🌙"]);
/** A thanks, an ok or a congratulation for one agent says something: the window below never holds it back. */
const MEANINGFUL: ReadonlySet<string> = new Set(["🙏", "+1", "🎉"]);
/** At most one agent's social reaction per person and conversation in this long (the agents' own `react` aside). */
export const SOCIAL_REACTION_WINDOW_MS = 12 * 3600_000;

/** From this need-any-agent score, a person's message the policy gave nobody is for the agents (R5): half the pick bar. */
export const DEFAULT_NEED = 0.25;
/** The most words a thanks, an ok or a sign-off has ("ありがとうございます" is five). */
export const ACK_MAX_WORDS = 5;

/** Below this need-any-agent score the step hears no agent needed: a rule's follow-up then picks nobody. */
export const NO_AGENT_NEED = 0.1;

/** How long an agent's question to a person in the chat (`@person …?`) takes their next message there as its answer. */
export const ASKED_REPLY_WINDOW_MS = 2 * 3600_000;

/** Another person's message this recent, right before, means people are talking among themselves (R5). */
export const PEOPLE_WINDOW_MS = 5 * 60_000;

/** At most this many default picks (R5, and `ALONE_STRATEGY`'s) a channel in a rolling hour: a runaway, like a bot posting, stops there. */
export const DEFAULT_PICKS_PER_HOUR = 6;

/** No other person in the channel: R2 sends a message there to its one agent. */
async function aloneInChannel(
  db: Executor,
  message: { orgId: string; channelId: string; authorUserId: string | null },
) {
  if (!message.authorUserId) return false;
  const [other] = await db
    .select({ id: channelMembers.id })
    .from(channelMembers)
    .where(
      and(
        eq(channelMembers.orgId, message.orgId),
        eq(channelMembers.channelId, message.channelId),
        sql`${channelMembers.userId} is not null`,
        ne(channelMembers.userId, message.authorUserId),
      ),
    )
    .limit(1);
  return !other;
}

/**
 * A message the router decides on itself (`message.posted` in jobs.ts): no @agent, whose runs start at once, no
 * answer to an agent's question, nothing delivered to a run in progress. Only these make a person's run of
 * messages: one of the others ends it on both sides.
 */
const routable = sql<boolean>`(cardinality(${messages.mentionedAgentIds}) = 0 and not (${messages.meta} ? 'answersQuestionId' or ${messages.meta} ? 'steeredRunIds'))`;

/**
 * The same person's next message here, within `quietMs` and before anyone else's, is one the router decides on
 * itself (`routable`): that one decides for this one too.
 */
async function continuedSoon(
  db: Executor,
  message: Pick<Message, "id" | "orgId" | "channelId" | "threadId" | "createdAt" | "authorUserId">,
  quietMs: number,
) {
  const [next] = await db
    .select({ authorUserId: messages.authorUserId, routable })
    .from(messages)
    .where(
      and(
        eq(messages.orgId, message.orgId),
        eq(messages.channelId, message.channelId),
        message.threadId ? eq(messages.threadId, message.threadId) : isNull(messages.threadId),
        isNull(messages.deletedAt),
        // Postgres keeps microseconds and `createdAt` is cut to milliseconds: the message itself is "after" it.
        ne(messages.id, message.id),
        gt(messages.createdAt, message.createdAt),
        lte(messages.createdAt, new Date(message.createdAt.getTime() + quietMs)),
      ),
    )
    .orderBy(asc(messages.createdAt))
    .limit(1);
  return next !== undefined && next.authorUserId === message.authorUserId && next.routable;
}

/** `lines` (oldest first) cut to `ROUTER_SLICE`: each to its share, the oldest dropped past `chars` in all. */
function sliced(first: RoutingLine | null, lines: RoutingLine[], chars = ROUTER_SLICE.chars): RoutingLine[] {
  const max = ROUTER_SLICE.charsPerMessage;
  const cut = (l: RoutingLine) => (l.body.length > max ? { ...l, body: `${cutText(l.body, max - 1)}…` } : l);
  const kept: RoutingLine[] = [];
  let total = 0;
  for (const l of lines.map(cut).reverse()) {
    total += l.body.length;
    if (total > chars) break;
    kept.unshift(l);
  }
  return first ? [cut(first), ...kept] : kept;
}

/** A quote reply's `meta.replyTo`, read as text from the database. */
const replyOf = (text: string | null): unknown => (text ? JSON.parse(text) : undefined);

/** Someone a message can name: a person by first name or handle, an agent by handle or first name. */
interface Nameable {
  id: string;
  /** A person's name, or an agent's `@handle`. */
  label: string;
  agent: boolean;
  keys: string[];
}

/** Lower case, no accents: how names are compared with a message's words. */
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const firstWord = (text: string) => fold(text).match(/[\p{L}\p{N}]+/u)?.[0] ?? "";
const agentNameable = (c: Pick<RoutingCandidate, "agentId" | "handle" | "name">): Nameable => ({
  id: c.agentId,
  label: `@${c.handle}`,
  agent: true,
  keys: [c.handle, firstWord(c.name)],
});

/**
 * Who `body` names besides `authorId`, by @ or by name: a whole first name or handle, any case and accent
 * ("boa noite BRÚNA" names Bruna).
 */
function namesIn(body: string, nameable: Nameable[], authorId: string | null): Nameable[] {
  const text = fold(body);
  const words = new Set([...(text.match(/[\p{L}\p{N}]+/gu) ?? []), ...(text.match(/[\p{L}\p{N}_-]+/gu) ?? [])]);
  return nameable.filter((n) => n.id !== authorId && n.keys.some((k) => k.length > 1 && words.has(fold(k))));
}

/**
 * The words that join a list of names, in the app's languages with spaced words: "alya e tycho", "alya and tycho". Never
 * any short word: "alya, ask tycho" names them apart. No "o" (an article in Portuguese: "alya, o tycho já viu?").
 */
const LIST_JOINERS: ReadonlySet<string> = new Set([
  "and",
  "or",
  "e",
  "ou",
  "y",
  "et",
  "und",
  "oder",
  "ed",
  "en",
  "of",
  "dan",
  "atau",
  "ve",
  "veya",
  "i",
  "oraz",
  "lub",
  "и",
  "или",
]);

/**
 * The agents `body` names together as one list: two or more names in a row, at most a joiner (`LIST_JOINERS`)
 * between two of them, and no other agent named apart. Else none.
 */
function listedAgents(body: string, agentNames: Nameable[]): string[] {
  const words = fold(body).match(/[\p{L}\p{N}_-]+/gu) ?? [];
  const idAt = words.map((w) => agentNames.find((n) => n.keys.some((k) => k.length > 1 && fold(k) === w))?.id);
  const at = idAt.flatMap((id, i) => (id ? [i] : []));
  const together = at.every(
    (i, j) =>
      j === 0 || i - (at[j - 1] ?? 0) === 1 || (i - (at[j - 1] ?? 0) === 2 && LIST_JOINERS.has(words[i - 1] ?? "")),
  );
  const ids = [...new Set(at.map((i) => idAt[i] as string))];
  return together && ids.length >= 2 ? ids : [];
}

/** A short message without a mention ("and now?"): by length only. */
export function isShortFollowUp(body: string) {
  const text = body.trim();
  if (!text || text.includes("@")) return false;
  return text.length <= 60 && wordCount(text) <= 8;
}
