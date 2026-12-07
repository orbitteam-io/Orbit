import type { RoutingCandidate, RoutingInput, RoutingResult } from "./types";

/** Past this chance that another agent already answered, nobody is picked. */
export const ALREADY_ANSWERED_THRESHOLD = 0.7;

/**
 * From this chance that a message is for every agent, several may answer (up to `maxAgents`); under it, one. A
 * question with one answer once went to every agent able to help ("how many subscriptions today?" to the PM and the
 * researcher, 2026-10-28), and both ran the same query and posted the same list.
 */
export const FOR_EVERYONE_THRESHOLD = 0.5;

/** From this chance that a message speaks to one agent, that agent is its `addressee` and the scores follow. */
export const SPOKEN_TO_THRESHOLD = 0.6;

/**
 * Whom a message speaks to decides among the agents it names ("alya pergunta pro tycho ai qual meu email mais
 * recente", 2026-10-31, went to Tycho, who has the email, not to Alya). An agent answers only as far as the message
 * speaks to it or to no agent in particular, and the one it speaks to as far as any agent should. `spokenTo` is the
 * chance it speaks to each agent, the rest to none. Under `SPOKEN_TO_THRESHOLD`, and for a message to every agent,
 * the scores stand: capping them all without lifting one would leave it to nobody.
 */
export function withAddressee<T extends Pick<RoutingResult, "agents" | "needsAgent" | "forEveryone">>(
  result: T,
  spokenTo: ReadonlyMap<string, number>,
): T & Pick<RoutingResult, "addressee"> {
  const [top] = [...spokenTo].sort((a, b) => b[1] - a[1]);
  const toEveryone = (result.forEveryone ?? 0) >= FOR_EVERYONE_THRESHOLD;
  if (!top || top[1] < SPOKEN_TO_THRESHOLD || toEveryone) return result;
  let toAnyAgent = 0;
  for (const p of spokenTo.values()) toAnyAgent += p;
  const given = (id: string) => Math.max(0, ...result.agents.filter((a) => a.agentId === id).map((a) => a.score));
  const ids = new Set([...result.agents.map((a) => a.agentId), ...spokenTo.keys()]);
  const agents = [...ids].map((agentId) => {
    const p = spokenTo.get(agentId) ?? 0;
    const capped = Math.min(given(agentId), 1 - toAnyAgent + p);
    return { agentId, score: Math.max(capped, (result.needsAgent ?? 0) * p) };
  });
  return { ...result, agents, addressee: top[0] };
}

/**
 * Whether the steps ask whom a message speaks to: only for a person's message, among two agents or more. An agent's
 * message brings another in only past its own bar (ADR 0034), which the addressee's floor would lift one past, and a
 * room's only agent would lose its `pass`.
 */
export function asksAddressee(input: Pick<RoutingInput, "candidates" | "authorUserId">) {
  return input.authorUserId !== null && input.candidates.length >= 2;
}

export interface RouterPolicy {
  /** The least score that is picked. */
  minScore: number;
  /** The most agents one message wakes, and more than one only when it is for all of them. */
  maxAgents: number;
  maxHops: number;
  /** The agent this person was just talking to needs only this (a follow-up without a mention is usually for it). */
  continuityMinScore?: number;
  /** In a channel with exactly one agent, a message to the room needs only this. */
  singleAgentMinScore?: number;
  /** How recent an exchange is to count as continuity. */
  continuityWindowMs?: number;
  /** An agent this sure is picked even when the need for any agent is low: the two can disagree, and this names one. */
  clearPickScore?: number;
}

export const DEFAULT_ROUTER_POLICY = {
  minScore: 0.5,
  /** A message to the room ("congratulate Mark, everyone") may wake several. */
  maxAgents: 4,
  clearPickScore: 0.8,
  continuityMinScore: 0.3,
  singleAgentMinScore: 0.35,
  /** How recent an exchange is to count as continuity. */
  continuityWindowMs: 10 * 60_000,
};

/** Under this need for any agent a message is for nobody; lower where the channel has one agent. */
export function needGateOf(policy: RouterPolicy, single: boolean) {
  return single ? Math.min(policy.minScore, policy.singleAgentMinScore ?? policy.minScore) : policy.minScore;
}

/**
 * The policy over a step's scores, all in code: candidates only, a bar per agent (lower for the one the person was
 * just talking to and for a channel's only agent), best first, one unless the message is for every agent
 * (`forEveryone`), and never more than `maxAgents`. A low need for any agent means nobody, unless continuity holds or
 * one agent is a clear pick (`clearPickScore`).
 */
export function selectAgents(
  candidates: RoutingCandidate[],
  result: RoutingResult,
  policy: RouterPolicy,
  context: { continuityAgentId?: string | null } = {},
): string[] {
  const allowed = new Set(candidates.map((c) => c.agentId));
  const rightHands = new Set(candidates.filter((c) => c.rightHand).map((c) => c.agentId));
  const single = candidates.length - rightHands.size === 1;
  const continuityId = context.continuityAgentId;
  const barOf = (agentId: string) => {
    let bar = policy.minScore;
    if (single && !rightHands.has(agentId)) bar = Math.min(bar, policy.singleAgentMinScore ?? bar);
    if (agentId === continuityId) bar = Math.min(bar, policy.continuityMinScore ?? bar);
    return bar;
  };
  const best = new Map<string, number>();
  for (const { agentId, score } of result.agents) {
    if (allowed.has(agentId) && Number.isFinite(score)) best.set(agentId, Math.max(best.get(agentId) ?? 0, score));
  }
  const continuing = continuityId && (best.get(continuityId) ?? 0) >= barOf(continuityId);
  const clearBar = policy.clearPickScore ?? Number.POSITIVE_INFINITY;
  const clearPick = [...best.values()].some((score) => score >= clearBar);
  const unneeded = result.needsAgent !== undefined && result.needsAgent < needGateOf(policy, single);
  if (unneeded && !continuing && !clearPick) return [];
  const most = (result.forEveryone ?? 0) >= FOR_EVERYONE_THRESHOLD ? policy.maxAgents : 1;
  return (
    [...best]
      .filter(([agentId, score]) => score >= barOf(agentId))
      .sort((a, b) => b[1] - a[1])
      .slice(0, most)
      .map(([agentId]) => agentId)
      // The right hand answers only as the best fit, never as one more voice of a message for everyone.
      .filter((agentId, i) => i === 0 || !rightHands.has(agentId))
  );
}
