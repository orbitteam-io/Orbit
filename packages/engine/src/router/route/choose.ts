import type { DecidedBy } from "../../events";
import { hasQuestionMark } from "../../format";
import {
  ALREADY_ANSWERED_THRESHOLD,
  DEFAULT_ROUTER_POLICY,
  FOR_EVERYONE_THRESHOLD,
  needGateOf,
  type RouterPolicy,
  selectAgents,
} from "../select";
import type { RoutingCandidate, RoutingResult } from "../types";
import type { Conversation } from "./conversation";
import { isShortFollowUp } from "./names";
import { socialEmojiOf } from "./react";
import {
  ANSWERS_SOMEONE,
  CLEAR_CHOICE,
  DEFAULT_NEED,
  DEFAULT_STRATEGY,
  NAMED_OVER_CONTINUITY,
  NO_AGENT_NEED,
} from "./rules";

/** Which default tier picked (R5): the agent the person talks with, the best placed one, or alone with the team. */
export type Fallback = "talk" | "best" | "alone" | null;

type RuleName = Extract<DecidedBy, { step: "rule" }>["rule"];

const byRule = (agentId: string, rule: RuleName, strategy = `rule:${rule}`): RoutingResult => ({
  agents: [{ agentId, score: 1 }],
  needsAgent: 1,
  strategy,
  decidedBy: { step: "rule", rule },
});

/**
 * No step could read a person's message: rules in code decide (ADR 0074 §4). R1 a reply to an agent, R2 the only
 * agent when the author is alone with it, R3 the agent of the author's own previous exchange unless the message
 * names a person. With no step to read it (the month's platform AI spent), a message with words in a talk with an
 * agent goes on with it: the agent the person talks with, else in a thread the last agent that spoke there. And a
 * step's failure is never silence (R5): the agent they talk with, else the best placed one, as a run that may pass;
 * not when no step could even try (no key, no sign-in), or every message would wake one.
 */
export async function ruleWhenUnread(input: {
  talk: Conversation;
  threadId: string | null;
  onlyAgentId: string | null;
  platformCapped: boolean;
  forSomeoneElse: boolean;
  failures: string[];
  capReached: () => Promise<boolean>;
}): Promise<{ result: RoutingResult; fallback: Fallback; mayPass: boolean } | null> {
  const { talk, forSomeoneElse } = input;
  const plain = !talk.namesPerson && !forSomeoneElse;
  if (talk.repliedAgentId) return { result: byRule(talk.repliedAgentId, "reply"), fallback: null, mayPass: false };
  if (input.onlyAgentId) return { result: byRule(input.onlyAgentId, "only_agent"), fallback: null, mayPass: false };
  if (talk.fromOwn && plain) return { result: byRule(talk.fromOwn, "follow_up"), fallback: null, mayPass: false };
  if (input.platformCapped && plain && !talk.peopleTalking && talk.hasWords) {
    const inThread = input.threadId
      ? (talk.conversation.find((m) => talk.isCandidate(m.authorAgentId))?.authorAgentId ?? null)
      : null;
    const goesOn = talk.talkingWith ?? inThread;
    if (goesOn) return { result: byRule(goesOn, "follow_up"), fallback: null, mayPass: false };
  }
  if (input.failures.length === 0 || forSomeoneElse || talk.peopleTalking || talk.isAck(0)) return null;
  if (await input.capReached()) return null;
  const agentId = talk.talkingWith ?? talk.bestPlaced(() => 0);
  if (!agentId) return null;
  return {
    result: byRule(agentId, "default", DEFAULT_STRATEGY),
    fallback: talk.talkingWith ? "talk" : "best",
    mayPass: true,
  };
}

/** What the decision came to: the agents chosen and every reason the receipt names. */
export interface Choice {
  chosen: string[];
  fallback: Fallback;
  selected: string[];
  followUp: boolean;
  resumes: boolean;
  duplicate: boolean;
  heldBack: boolean;
  namedAll: boolean;
  led: boolean;
  /** The agent the person talks to now (`RouteResult.continuityAgentId`). */
  talkingTo: string | null;
  /** The one agent picked before any rule held it back. */
  only: string | undefined;
  /** The hour's cap held back a default pick that was asked of it. */
  capped: boolean;
}

/**
 * From what a step (or a rule) decided to the agents that answer: the policy's pick, the person's talk with an agent,
 * R5's default pick, the alone rule (ADR 0137 §5) and the channel's responsible agent (ADR 0095).
 */
export async function chooseAgents(input: {
  talk: Conversation;
  decided: RoutingResult;
  candidates: RoutingCandidate[];
  policy: RouterPolicy;
  byAgent: boolean;
  forSomeoneElse: boolean;
  onlyAgentId: string | null;
  leadAgentId: string | null;
  fallback: Fallback;
  rootAuthorUserId: string | null | undefined;
  capReached: () => Promise<boolean>;
  aloneHere: () => Promise<boolean>;
  leadAtWork: (leadId: string) => Promise<boolean>;
}): Promise<Choice> {
  const { talk, decided, policy, byAgent, forSomeoneElse } = input;
  const { members, repliedAgentId, lastTalkedTo, namesPerson } = talk;
  let fallback = input.fallback;
  let capped = false;
  const underDefaultCap = async () => {
    capped = await input.capReached();
    return !capped;
  };
  const addressee = !byAgent && talk.isCandidate(decided.addressee) ? decided.addressee : null;
  const scoreOf = (agentId: string | null) =>
    Math.max(0, ...decided.agents.filter((a) => a.agentId === agentId).map((a) => a.score));
  const clearPickScore = policy.clearPickScore ?? DEFAULT_ROUTER_POLICY.clearPickScore;
  const needs = decided.needsAgent ?? 0;
  const gate = needGateOf(policy, members.length === 1);
  const clearBest = (pass: (agentId: string) => boolean) =>
    !!decided.best && pass(decided.best.agentId) && decided.best.confidence >= CLEAR_CHOICE;

  // Whom the message speaks to: the step's addressee, else the first candidate it names. For someone else, only
  // that agent may answer, if any.
  const spokenTo = addressee ?? talk.address.find((n) => n.agent && talk.isCandidate(n.id))?.id ?? null;
  // Several agents named as one list and no person ("alya, tycho e lyra, vocês estão aí?") speaks to each of them,
  // unless the step heard it speak to one (named apart, it speaks to one: `SPOKEN_TO`).
  const namedAll = !forSomeoneElse && !addressee && !namesPerson && talk.listed.length >= 2;
  // The channel's one agent spoke here within continuity's window: a short follow-up ("e o relatório?") is for it,
  // whatever the need score says (an ok or a thanks still gets its reaction, `heldBack`).
  const sole = members.length === 1 ? members[0] : undefined;
  const soleFollowUp =
    !byAgent &&
    !forSomeoneElse &&
    sole !== undefined &&
    !namesPerson &&
    !talk.peopleTalking &&
    talk.recent.some((m) => m.authorAgentId === sole.agentId && m.threadId === talk.threadId) &&
    isShortFollowUp(talk.saidText);
  let byPolicy: string[];
  if (forSomeoneElse) byPolicy = spokenTo ? [spokenTo] : [];
  else if (namedAll) byPolicy = talk.listed.slice(0, policy.maxAgents);
  else
    byPolicy = selectAgents(input.candidates, decided, policy, {
      continuityAgentId: addressee ?? talk.continuityAgentId,
    });
  const picked = soleFollowUp && byPolicy.length === 0 ? [sole.agentId] : byPolicy;

  // Speaking to no agent in particular, a message given to another agent stays with the agent this person last
  // talked to when that one could do it too: it clears its own bar (`minScore`) and, alone, the need check; unless
  // the message clearly fits another agent better (`CLEAR_CHOICE`, or `clearlyAnother` by the scores). "me de bom dia
  // todo dia ás 8:30 da manha", 23 minutes after a talk with Alya, went to Tycho on 0.63 to her 0.55 (2026-10-31).
  // It only settles which agent answers: a message given to that agent already, or to nobody, stays as it is.
  const resumes =
    !addressee &&
    lastTalkedTo !== null &&
    picked.length === 1 &&
    picked[0] !== lastTalkedTo &&
    scoreOf(lastTalkedTo) >= policy.minScore &&
    ((decided.needsAgent ?? 1) >= policy.minScore || scoreOf(lastTalkedTo) >= clearPickScore) &&
    !clearBest((id) => id !== lastTalkedTo);
  // The agent a step is sure the message speaks to is whom the person talks to now: over who spoke last ("alya,
  // pergunta pro tycho…" right after Tycho spoke, 2026-10-31), and over the agent replied to once it clears its own
  // bar (a reply that only hands over, "isso é com a alya", stays with the agent replied to).
  let talkingTo: string | null;
  if (addressee && (repliedAgentId === null || picked.includes(addressee))) talkingTo = addressee;
  else talkingTo = resumes ? lastTalkedTo : talk.continuityAgentId;
  // Short follow-ups without a mention ("and now?") and replies to an agent go only to the agent the person talks
  // to, unless heard as for several agents or (not replying) clearly for another ("tem sim alya, tenta dnv" right
  // after Tycho spoke: a name beats who spoke last). So does a message heard speaking to the agent picked, and one
  // for the agent last talked to (`resumes`). A short message heard as for nobody stays with people.
  const clearlyAnother =
    repliedAgentId === null &&
    picked.some(
      (id) =>
        id !== talkingTo && scoreOf(id) >= clearPickScore && scoreOf(id) >= scoreOf(talkingTo) + NAMED_OVER_CONTINUITY,
    );
  // The failure fallback chose already, as a run that may pass: no follow-up marks it or moves it.
  const followUp =
    fallback === null &&
    !forSomeoneElse &&
    talkingTo !== null &&
    (repliedAgentId !== null ||
      (talkingTo === addressee && picked.includes(talkingTo)) ||
      resumes ||
      (isShortFollowUp(talk.saidText) && picked.length > 0)) &&
    picked.length < 2 &&
    !clearlyAnother;
  // Another agent answered this in the thread already: no second answer piled on. Not when the person asks the
  // agent they talk to again ("e qual o intervalo dessa sua rotina?", 2026-10-19).
  const duplicate =
    !followUp &&
    !namedAll &&
    !(talkingTo !== null && picked.includes(talkingTo)) &&
    (decided.alreadyAnswered ?? 0) >= ALREADY_ANSWERED_THRESHOLD;
  let pick = picked;
  if (followUp && talkingTo) pick = [talkingTo];
  else if (duplicate) pick = [];
  // A rule never answers for the step: an ok, a thanks or an "I'll wait" (the step's `social`, else `isAck`) gets
  // the agent's reaction rather than a run, and a follow-up the step needs no agent for gets nobody. Not when the
  // agent's last words here asked something, nor for an answer to its question to this person.
  const only = pick.length === 1 ? pick[0] : undefined;
  const social = decided.social ? decided.social.react : talk.isAck(needs);
  let heldBack = false;
  if (!byAgent && !talk.answersAgent) {
    if (namedAll) heldBack = social;
    else if (only !== undefined && !talk.askedHere(only)) {
      heldBack = social || (followUp && !picked.includes(only) && (decided.needsAgent ?? 1) < NO_AGENT_NEED);
    }
  }
  const selected = talk.forPeople || heldBack ? [] : pick;
  let chosen = selected;
  const ack = talk.isAck(needs);
  const open = !byAgent && !input.onlyAgentId && !forSomeoneElse && !duplicate;

  // R5 (ADR 0074, "A message for the agents always gets one"): a person's message the policy gave nobody, that is
  // for the agents, gets one: the agent it speaks to, as the step's own pick; else, unless people talk among
  // themselves, the agent they talk with or the best placed one, at most `DEFAULT_PICKS_PER_HOUR` a channel. Never
  // one for a person, one answered already, or an ack ("valeu" after an answer wakes nobody).
  if (open && selected.length === 0 && !talk.toPerson && !heldBack && !ack) {
    if (addressee) chosen = [addressee];
    else {
      const forAgents =
        (decided.forEveryone ?? 0) >= FOR_EVERYONE_THRESHOLD ||
        needs >= gate ||
        // Talking with an agent is no reason alone ("vou almoçar agora, volto em uma hora" needs nobody): a question,
        // or some need, is for the agent ("Entenderam?").
        (!talk.peopleTalking &&
          ((talk.talkingWith !== null && hasQuestionMark(talk.saidText)) || needs >= DEFAULT_NEED));
      if (forAgents && (await underDefaultCap())) {
        const agentId = talk.talkingWith ?? talk.bestPlaced(scoreOf, decided.best);
        if (agentId) {
          fallback = talk.talkingWith ? "talk" : "best";
          chosen = [agentId];
        }
      }
    }
  }
  // Alone here with two agents or more (ADR 0137 §5), what nobody took still gets one: a greeting or small talk goes
  // to the best placed agent, in a run it may pass on. Not what the step heard as a thanks, an ok or affection, a few
  // words right after an agent answered this person ("valeu" closes that exchange), one answered already, a reply in
  // another person's thread, or past the hour's default picks.
  if (
    chosen.length === 0 &&
    open &&
    !talk.peopleTalking &&
    !talk.otherPerson(input.rootAuthorUserId) &&
    !ANSWERS_SOMEONE.has(socialEmojiOf(decided, talk.saidText)) &&
    !(ack && talk.thankedAgent()) &&
    (await input.aloneHere()) &&
    (await underDefaultCap())
  ) {
    const agentId = talk.bestPlaced(scoreOf, decided.best);
    if (agentId) {
      fallback = "alone";
      chosen = [agentId];
    }
  }

  // The channel's responsible agent (ADR 0095, addendum of 2026-11-23) takes what a person says to the room: a
  // message given to several agents without naming them as a list gets its one answer, and a default pick is its,
  // not the best placed one's. What speaks to another agent, replies to it, follows a talk with it or clearly fits it
  // keeps its pick, and so does the room while the lead is at work here (the message would wait for that turn).
  const leadId = !byAgent && !forSomeoneElse && talk.isCandidate(input.leadAgentId) ? input.leadAgentId : null;
  let led = false;
  if (leadId) {
    const another = (id: string | null | undefined) => !!id && id !== leadId;
    const roomPick =
      (chosen.length >= 2 && !namedAll) ||
      ((fallback === "best" || (fallback === "alone" && !another(talk.talkingWith))) &&
        chosen[0] !== leadId &&
        !clearBest(another));
    if (!another(spokenTo) && !another(repliedAgentId) && roomPick && !(await input.leadAtWork(leadId))) {
      chosen = [leadId];
      led = true;
    }
    // The step's own pick of the lead alone, for what was said to the room (not to it by name, not a reply to it, not
    // a follow-up of a talk with it), is its turn as the lead too: it answers for the team with the channel's agents.
    if (!led && chosen.length === 1 && chosen[0] === leadId && spokenTo !== leadId && repliedAgentId !== leadId) {
      led = !followUp;
    }
  }
  return { chosen, fallback, selected, followUp, resumes, duplicate, heldBack, namedAll, led, talkingTo, only, capped };
}
