import { eq, schema } from "@cyryx-orbit/db";
import { summarizeGrants } from "../../capabilities";
import { requesterOf } from "../../dispatch";
import { type DecidedBy, MENTION_NEEDED } from "../../events";
import { cutText, hasQuestionMark } from "../../format";
import { appAuthorOf } from "../../integrations/author";
import { PLATFORM_CAP } from "../../limits";
import { wakeForRuns } from "../../machine-wake";
import { AGENT_CHIME_IN_MAX_HOP, getMessage } from "../../messages";
import { isRightHand, RIGHT_HAND_AUTO, RIGHT_HAND_ROUTING_ABOUT } from "../../right-hand";
import { KEPT_ON_HOLD, NO_AI } from "../../runs";
import { billingHold, OrgDeletingError, standingRefusal } from "../../standing";
import { DEFAULT_ROUTER_POLICY, type RouterPolicy } from "../select";
import { RouterChainEnd, RouterSkip, type RoutingCandidate, type RoutingResult } from "../types";
import { chooseAgents, type Fallback, ruleWhenUnread } from "./choose";
import { readConversation } from "./conversation";
import { reactToSocial } from "./react";
import {
  aloneInChannel,
  authorNameOf,
  candidateRows,
  channelOf,
  continuedSoon,
  conversationOf,
  defaultCapReached,
  grantsOf,
  leadAtWork,
} from "./reads";
import { reasonOf, storeAndStart, storeDecision } from "./record";
import { AGENT_CHIME_IN_SCORE, ALONE_STRATEGY, DEFAULT_STRATEGY, SYSTEM_LINE_META } from "./rules";
import type { RouteResult, RouterDeps } from "./types";

/** What an agent's message must clear to bring in one more agent (ADR 0034): one clear pick, never a weak one. */
function chimeInPolicy(policy: RouterPolicy): RouterPolicy {
  return {
    ...policy,
    minScore: Math.max(policy.minScore, AGENT_CHIME_IN_SCORE),
    maxAgents: 1,
    clearPickScore: AGENT_CHIME_IN_SCORE,
    continuityMinScore: undefined,
    singleAgentMinScore: undefined,
  };
}

/** A candidate as the step reads it: the right hand by its routing description, any other agent by its role. */
function candidateOf(row: Awaited<ReturnType<typeof candidateRows>>[number]): RoutingCandidate {
  const base = { agentId: row.agentId, handle: row.handle, name: row.name };
  if (isRightHand(row)) {
    return { ...base, role: row.role || RIGHT_HAND_AUTO.role, about: RIGHT_HAND_ROUTING_ABOUT, rightHand: true };
  }
  return { ...base, role: row.role, about: cutText(row.instructions, 300) };
}

/**
 * Who answers a message nobody mentioned an agent in (job `message.posted`). Code picks the candidates (the channel's
 * active agents that answer by themselves); the chain only scores them, and the policy picks at most `maxAgents`
 * above `minScore`. An agent's message goes through it too (ADR 0034): never its author, one agent at most, only a
 * clear pick (`AGENT_CHIME_IN_SCORE`), never from an answer to an answer (`AGENT_CHIME_IN_MAX_HOP`). One decision per
 * message, stored with every score. A person's message is decided at once; their next one within `quietMs`, already
 * in and decided by the router too, decides for both (`continued`). The agent a person's message speaks to answers
 * it, addressed, over who spoke last and over the agent replied to once the router picks it. One that speaks to no
 * agent in particular stays with the agent the person last talked to in the last half hour when that one could do it
 * too and it doesn't clearly fit another better. A person's message the policy gives nobody goes to the agent it
 * speaks to, else to the best placed agent when it needs one (R5); alone with two agents or more, the best placed one
 * takes what is left, greetings included (ADR 0137 §5), but thanks and an ok.
 *
 * When no step can read a person's message, rules in code pick (ADR 0074 §4, `ruleWhenUnread`), else nobody
 * (`mention_needed`, stored with every candidate and what failed). Nothing is retried through the outbox. With no AI
 * in the organization (`hasAi`) nothing is asked: `no_ai`. Past its platform AI for the month without a small model
 * of its own, no step is asked either: those rules and the agent the person talks with decide, else `platform_cap`.
 *
 * `options`, for a message the triage took out of an agent's task as someone else's (`ROUTE_RELEASED_JOB`):
 * `except` leaves that agent out (the lean toward the agent just talked to would hand it straight back), and
 * `forSomeoneElse` lets only an agent the message speaks to answer it, never one a rule or a score supplies.
 */
export async function routeMessage(
  deps: RouterDeps,
  input: { orgId: string; messageId: string },
  options: { except?: readonly string[]; forSomeoneElse?: boolean } = {},
): Promise<RouteResult> {
  const started = performance.now();
  const { db } = deps;
  const forSomeoneElse = options.forSomeoneElse === true;
  // A workspace on hold, suspended or being deleted asks no step (Gyro bills the server): nobody answers there now.
  const refusal = await standingRefusal(db, input.orgId);
  const paused = {
    runs: [],
    skipped: refusal instanceof OrgDeletingError ? "org_deleting" : "org_paused",
  } as const satisfies RouteResult;
  // Waiting for its first plan, a person's message still reaches the candidates, kept for after it (`no_ai`).
  const waitsForPlan = (await billingHold(db, input.orgId)) === "payment";
  if (refusal && !waitsForPlan) return paused;
  const stored = await getMessage(db, input.orgId, input.messageId);
  if (!stored) return { runs: [], skipped: "message_missing" };
  // An integration app's message (ADR 0251) is routed like a person's, the app its author (`app:<id>`, never a user
  // id): its own earlier messages are its talk, nobody else's are, and nobody stands behind it.
  const app = stored.authorType === "app" ? appAuthorOf(stored.meta) : null;
  const message = app ? { ...stored, authorUserId: `app:${app.id}` } : stored;
  if (waitsForPlan && message.authorType !== "person") return paused;
  const byAgent = message.authorType === "agent" && message.authorAgentId !== null;
  const skip = (skipped: NonNullable<RouteResult["skipped"]>): RouteResult => ({ runs: [], skipped });
  if (message.authorType !== "person" && !byAgent && !app) return skip("not_a_person");
  if (byAgent && SYSTEM_LINE_META.some((key) => key in message.meta)) return skip("system_line");
  if (message.mentionedAgentIds.length > 0) return skip("has_mentions");
  if (message.hop >= deps.policy.maxHops || (byAgent && message.hop >= AGENT_CHIME_IN_MAX_HOP)) {
    return skip("hop_limit");
  }
  const policy = byAgent ? chimeInPolicy(deps.policy) : deps.policy;
  // The person behind it (`authority.ts`): the author, or for an agent's message the person behind its run.
  const personId = byAgent ? await requesterOf(db, message) : app ? null : message.authorUserId;
  const [already] = await db
    .select({ id: schema.routingDecisions.id })
    .from(schema.routingDecisions)
    .where(eq(schema.routingDecisions.messageId, message.id));
  if (already) return skip("already_routed");

  const rows = await candidateRows(db, message, byAgent, personId);
  let candidates = rows.filter((r) => !options.except?.includes(r.agentId)).map(candidateOf);
  // Out of office (ADR 0084 §12): with nothing to think with until a reset, an agent doesn't answer a message nobody
  // mentioned it in; a mention still reaches it.
  if (deps.outOfOffice && candidates.length > 0) {
    const out = await deps
      .outOfOffice(
        message.orgId,
        candidates.map((c) => c.agentId),
      )
      .catch(() => new Set<string>());
    candidates = candidates.filter((c) => !out.has(c.agentId));
  }
  // A channel with no agent of its own is people talking: there the right hand answers only when named.
  if (candidates.every((c) => c.rightHand)) candidates = [];
  if (candidates.length === 0) return waitsForPlan ? paused : skip("no_candidates");
  // Routed to nobody without asking any step, and why (the receipts say it).
  const unrouted = async (reason: typeof NO_AI | typeof PLATFORM_CAP, strategy: string = NO_AI) => {
    const fresh = await storeDecision(db, message, { strategy, candidates: [], error: reason });
    return fresh ? ({ runs: [], selected: [], reason } satisfies RouteResult) : skip("already_routed");
  };
  // No AI anywhere in the organization: nobody could answer, whatever the step (Gyro only scores, so it never misses
  // a key). Stored as `no_ai`, which "Responder agora" routes again once an AI is connected.
  if (waitsForPlan) return { ...(await unrouted(NO_AI, KEPT_ON_HOLD)), held: true };
  if (deps.hasAi && !(await deps.hasAi(message.orgId))) return unrouted(NO_AI);
  // Past the workspace's platform AI for the month, its own small model still picks (the chain skips Gyro). Without
  // one no step reads the message, but the rules in code still answer it: they cost nothing, and the agents think
  // on their own plans.
  const platformCapped =
    (await deps.platformCapReached?.(message.orgId)) === true &&
    !(await deps.routing?.smallModel(message.orgId).catch(() => null));
  if (platformCapped && byAgent) return unrouted(PLATFORM_CAP);
  const quietMs = byAgent ? 0 : (deps.quietMs ?? 0);
  // Decided at once, never waited on (ADR 0112): what the person adds next joins the run this starts. Only their
  // next message, already in (a busy queue), decides for both.
  if (quietMs > 0 && (await continuedSoon(db, message, quietMs))) return skip("continued");
  // What each candidate can reach, by name ("Sentry"): a question about an app goes to whoever has it.
  const { granted, apps } = await grantsOf(
    db,
    message.orgId,
    candidates.map((c) => c.agentId),
  );
  for (const c of candidates) {
    c.can = summarizeGrants(
      granted.filter((g) => g.agentId === c.agentId),
      apps,
    );
  }

  const channelRow = await channelOf(db, message);
  if (!channelRow) return skip("message_missing");
  const { kind: channelKind, leadAgentId, ...channel } = channelRow;
  const [history, [root], people, personal] = await conversationOf(db, message);
  if (byAgent && leadAgentId && message.authorAgentId === leadAgentId) return skip("lead_spoke");
  if (byAgent) {
    // Bringing someone in: agents that spoke here already are no new voices.
    const spoke = new Set<string>();
    for (const m of root ? [...history, root] : history) if (m.authorAgentId) spoke.add(m.authorAgentId);
    candidates = candidates.filter((c) => !spoke.has(c.agentId));
    if (candidates.length === 0) return skip("no_candidates");
  }
  const [author] = app ? [{ name: app.name }] : await authorNameOf(db, message);

  const talk = readConversation({
    message,
    byAgent,
    history,
    root,
    people,
    candidates,
    quietMs,
    windowMs: deps.policy.continuityWindowMs ?? DEFAULT_ROUTER_POLICY.continuityWindowMs,
  });
  // In a channel, an agent's message that names nobody and asks nothing brings nobody in: the step is asked only
  // about one that does. In a DM the other agent is whom it talks to (an agents' DM carries hand-offs back).
  if (byAgent && channelKind !== "dm" && !hasQuestionMark(message.body) && talk.namesOf(message).length === 0) {
    return skip("asks_nobody");
  }
  // No other person here (R2 asks it): read once, and only when needed.
  let alone: Promise<boolean> | undefined;
  const aloneHere = () => {
    alone ??= aloneInChannel(db, message);
    return alone;
  };
  const { members } = talk;
  // R2: a person alone in the channel with its one agent.
  const onlyAgentId =
    !byAgent && !forSomeoneElse && members.length === 1 && (await aloneHere()) ? (members[0]?.agentId ?? null) : null;
  const capReached = () => defaultCapReached(db, message);

  let result: RoutingResult | null = null;
  let failures: string[] = [];
  let fallback: Fallback = null;
  // A default pick the agent may pass on: one the router could not read.
  let mayPass = false;
  try {
    if (platformCapped) throw new RouterSkip(PLATFORM_CAP);
    result = await deps.strategy.decide({
      orgId: message.orgId,
      channel,
      message: {
        id: message.id,
        author: author?.name ?? "someone",
        body: talk.saidLines.map((l) => l.body).join("\n"),
        ...(talk.saidNames.length > 0 ? { names: talk.saidNames } : {}),
      },
      thread: talk.thread,
      candidates,
      continuityHandle: talk.continuityHandle,
      aloneWith: onlyAgentId ? (members[0]?.handle ?? null) : null,
      authorUserId: byAgent ? null : message.authorUserId,
      ruleDecides: talk.repliedAgentId !== null || onlyAgentId !== null,
      personal,
    });
    failures = result.failures ?? [];
  } catch (error) {
    if (error instanceof RouterChainEnd) failures = error.failures;
    else if (error instanceof RouterSkip) failures = [];
    else failures = [`${deps.strategy.name}: ${error instanceof Error ? error.message : String(error)}`];
  }
  if (!result && !byAgent) {
    const ruled = await ruleWhenUnread({
      talk,
      threadId: message.threadId,
      onlyAgentId,
      platformCapped,
      forSomeoneElse,
      failures,
      capReached,
    });
    if (ruled) ({ result, fallback, mayPass } = ruled);
  }
  const error = failures.length > 0 ? failures.join("; ").slice(0, 500) : null;
  if (!result && platformCapped) return unrouted(PLATFORM_CAP);
  const social = (decided: RoutingResult | null, heldFor: string | null) =>
    reactToSocial({ deps, message, byAgent, talk, decided, heldFor });
  if (!result) {
    // Stored with every candidate, so the receipt and its reason survive a reload.
    const fresh = await storeDecision(db, message, {
      strategy: "none",
      candidates: members.map((c) => ({ agentId: c.agentId, score: 0 })),
      selectedAgentIds: [],
      error,
    });
    if (!fresh) return skip("already_routed");
    const reacted = await social(null, null);
    return {
      runs: [],
      selected: [],
      ...(reacted ? { reacted } : {}),
      seenBy: members.map((c) => c.agentId),
      reason: MENTION_NEEDED,
    };
  }
  const decided = result;
  const choice = await chooseAgents({
    talk,
    decided,
    candidates,
    policy,
    byAgent,
    forSomeoneElse,
    onlyAgentId,
    leadAgentId,
    fallback,
    rootAuthorUserId: root?.authorUserId,
    capReached,
    aloneHere,
    leadAtWork: (leadId) => leadAtWork(db, message, leadId),
  });
  const { chosen } = choice;
  fallback = choice.fallback;
  // Who read it, as the receipts show: the channel's agents, and the right hand only when it answers.
  const seen = candidates.filter((c) => !c.rightHand || chosen.includes(c.agentId));
  const stepName = decided.strategy ?? deps.strategy.name;
  let strategy = stepName;
  let decidedBy: DecidedBy | undefined = decided.decidedBy;
  if (fallback) {
    strategy = fallback === "alone" ? ALONE_STRATEGY : DEFAULT_STRATEGY;
    decidedBy = { step: "rule", rule: fallback === "alone" ? "alone" : "default" };
  }
  const runs = await storeAndStart(
    db,
    message,
    {
      strategy,
      candidates: seen.map((c) => ({
        agentId: c.agentId,
        score: decided.agents.find((a) => a.agentId === c.agentId)?.score ?? 0,
      })),
      needsAgentScore: decided.needsAgent ?? null,
      selectedAgentIds: chosen,
      reason: reasonOf({
        choice,
        decided,
        policy,
        forPeople: talk.forPeople,
        mayPass,
        soleMember: members.length === 1,
        stepName,
      }),
      usageRecordId: decided.usageRecordId ?? null,
      error,
    },
    chosen,
    () => performance.now() - started,
  );
  if (!runs) return skip("already_routed");
  void wakeForRuns(
    db,
    input.orgId,
    runs.map((r) => r.agentId),
  );
  const reacted =
    chosen.length === 0 ? await social(decided, choice.heldBack ? (choice.only ?? null) : null) : undefined;
  return {
    runs,
    selected: chosen,
    ...(reacted ? { reacted } : {}),
    seenBy: seen.map((c) => c.agentId),
    continuityAgentId: choice.talkingTo,
    ...(decidedBy ? { decidedBy } : {}),
  };
}
