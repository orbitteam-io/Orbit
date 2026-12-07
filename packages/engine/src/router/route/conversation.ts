import { isConfidential } from "../../confidential";
import { quotedLine } from "../../context";
import { hasQuestionMark, wordCount } from "../../format";
import type { Message, ReplyRef } from "../../messages";
import { ROUTER_MESSAGE_CHARS } from "../prompt";
import type { RoutingCandidate, RoutingLine, RoutingResult } from "../types";
import { agentNameable, firstWord, listedAgents, type Nameable, namesIn } from "./names";
import type { HistoryLine } from "./reads";
import {
  ACK_MAX_WORDS,
  ALONE_STRATEGY,
  ASKED_REPLY_WINDOW_MS,
  DEFAULT_NEED,
  DEFAULT_STRATEGY,
  PEOPLE_WINDOW_MS,
  ROUTER_SLICE,
} from "./rules";
import { replyOf, sliced } from "./slice";

/** The message being routed, with an app author already written as `app:<id>`. */
export type RoutedMessage = Pick<
  Message,
  "id" | "body" | "meta" | "threadId" | "createdAt" | "authorUserId" | "authorAgentId" | "mentionedUserIds"
>;

export interface ConversationInput {
  message: RoutedMessage;
  byAgent: boolean;
  /** What came before it, newest first (`conversationOf`). */
  history: HistoryLine[];
  /** The message a reply sits under. */
  root: HistoryLine | undefined;
  people: { id: string; name: string; handle: string | null }[];
  candidates: RoutingCandidate[];
  quietMs: number;
  /** Continuity's window (`RouterPolicy.continuityWindowMs`). */
  windowMs: number;
}

const age = (message: { createdAt: Date }, m: { createdAt: Date }) =>
  message.createdAt.getTime() - m.createdAt.getTime();
const hasWords = (text: string) => /[\p{L}\p{N}]/u.test(text);
const lastLineAsks = (body: string | undefined) => hasQuestionMark(body?.trim().split("\n").at(-1) ?? "");

/**
 * Everything the router reads from the conversation itself, before any step weighs the message: whom it names and
 * speaks to, the agent the person is talking with, whom a reply is for, and the lines a step reads. No database:
 * what it reads was read already.
 */
export function readConversation(input: ConversationInput) {
  const { message, byAgent, history, root, people, candidates, quietMs, windowMs } = input;
  const ofPerson = !byAgent;
  const withRoot = root ? [...history, root] : history;
  const isCandidate = (id: string | null | undefined): id is string => !!id && candidates.some((c) => c.agentId === id);

  // The person's own messages right before this one, here, each within the quiet period of the next and each one the
  // router decides on itself: decided together with it, as one message (their own jobs stopped as `continued`).
  const run: HistoryLine[] = [];
  for (const m of history) {
    if (m.threadId !== message.threadId) continue;
    const ends = !m.authorUserId || m.authorUserId !== message.authorUserId || !m.routable;
    if (ends || age(run[0] ?? message, m) > quietMs) break;
    run.unshift(m);
  }
  const before = history.filter((m) => !run.includes(m));

  const nameable: Nameable[] = people.map((p) => ({
    id: p.id,
    label: p.name,
    agent: false,
    keys: [firstWord(p.name), p.handle ?? ""],
  }));
  nameable.push(...candidates.map(agentNameable));
  for (const m of withRoot) {
    if (m.authorAgentId && m.agentHandle && !nameable.some((n) => n.id === m.authorAgentId)) {
      nameable.push({ id: m.authorAgentId, label: `@${m.agentHandle}`, agent: true, keys: [m.agentHandle] });
    }
  }
  const namesOf = (m: { body: string; authorUserId: string | null; authorAgentId: string | null }) =>
    namesIn(m.body, nameable, m.authorUserId ?? m.authorAgentId);

  // Whom the person speaks to: whom this message names, else whom their own messages just before it named ("boa
  // tarde walter", then "como esta hoje"). Speaking to a person, they carry on no talk with an agent.
  let address: Nameable[] = [];
  if (ofPerson) {
    address = namesOf(message);
    for (const m of history) {
      if (address.length > 0) break;
      if (m.threadId !== message.threadId) continue;
      if (m.authorUserId !== message.authorUserId || age(message, m) > windowMs) break;
      address = namesOf(m);
    }
  }
  const namesPerson = address.some((n) => !n.agent);
  const namesAgent = address.some((n) => n.agent);
  // The candidates the message names together as one list ("alya, tycho e lyra").
  const listed = ofPerson
    ? listedAgents(
        message.body,
        nameable.filter((n) => n.agent && isCandidate(n.id)),
      )
    : [];
  const toPerson = namesPerson && !namesAgent;
  const continues = ofPerson && !toPerson;
  const recent = before.filter((m) => age(message, m) <= windowMs);

  // Continuity is a person's thing: an agent's message has none. The agent they last talked to: the one whose
  // message sits right before this one ("did you check?" is for whoever just spoke), else the one their previous
  // message addressed, else the first agent that answered it, else whoever spoke here last.
  const justSpoke = continues ? recent[0]?.authorAgentId : null;
  const previous = ofPerson ? recent.find((m) => m.authorUserId && m.authorUserId === message.authorUserId) : undefined;
  // From the author's own previous message (they addressed the agent, or it answered them): the only continuity R3
  // trusts, since whoever spoke last may have been talking to someone else.
  let fromOwn: string | null = null;
  if (previous) {
    const addressed = previous.mentionedAgentIds.filter(isCandidate);
    if (addressed.length === 1) fromOwn = addressed[0] ?? null;
    else {
      let firstAnswer: HistoryLine | undefined;
      for (const m of recent) {
        if (m.createdAt <= previous.createdAt || !isCandidate(m.authorAgentId)) continue;
        if (!firstAnswer || m.createdAt.getTime() < firstAnswer.createdAt.getTime()) firstAnswer = m;
      }
      fromOwn = firstAnswer?.authorAgentId ?? null;
    }
  }
  let continuityAgentId: string | null = null;
  if (continues) {
    continuityAgentId = isCandidate(justSpoke) ? justSpoke : fromOwn;
    continuityAgentId ??= recent.find((m) => isCandidate(m.authorAgentId))?.authorAgentId ?? null;
  }

  // A person's quote reply to an agent's message is for that agent (like a follow-up, whatever its length), also
  // when more of their messages came right after it.
  const quotedAgentOf = (replyTo: unknown) => {
    const author = (replyTo as { author?: { type?: unknown; id?: unknown } } | undefined)?.author;
    return author?.type === "agent" && typeof author.id === "string" && isCandidate(author.id) ? author.id : null;
  };
  let quotedAgentId: string | null = null;
  if (ofPerson) {
    const quotes = [message.meta.replyTo, ...[...run].reverse().map((m) => replyOf(m.replyTo))];
    for (const quote of quotes) {
      quotedAgentId = quotedAgentOf(quote);
      if (quotedAgentId) break;
    }
  }
  // A reply under an agent's message (in its thread) is for that agent the same way, while no other agent spoke
  // there ("nos nao subimos isso" under Tycho's routine report an hour later, 2026-10-23).
  const rootAgentId =
    ofPerson &&
    isCandidate(root?.authorAgentId) &&
    history.every((m) => !m.authorAgentId || m.authorAgentId === root?.authorAgentId)
      ? (root?.authorAgentId ?? null)
      : null;
  // An agent's recent question to this person (its latest message in this conversation mentions them and asks),
  // with nobody else speaking since: what they write next answers it, whatever the scores. A short "pode sim" reads
  // like an ok and would otherwise reach nobody.
  const conversation = [...history.filter((m) => m.threadId === message.threadId), ...(root ? [root] : [])];
  const lastOther = ofPerson ? conversation.find((m) => m.authorUserId !== message.authorUserId) : undefined;
  const askedAgentId =
    lastOther &&
    isCandidate(lastOther.authorAgentId) &&
    message.authorUserId &&
    lastOther.mentionedUserIds.includes(message.authorUserId) &&
    hasQuestionMark(lastOther.body) &&
    age(message, lastOther) <= ASKED_REPLY_WINDOW_MS
      ? lastOther.authorAgentId
      : null;
  // A message that @mentions people and no agent is for them: no reply rule gives it to an agent, but an answer to
  // an agent's own question to this person still goes to it, unless it is nothing but the mentions.
  const said = [...run, message];
  const mentionsPeople = ofPerson && said.some((m) => m.mentionedUserIds.length > 0);
  const onlyMentions =
    mentionsPeople &&
    !hasWords(
      said
        .map((m) => m.body)
        .join(" ")
        .replace(/@[\w.-]+/g, ""),
    );
  const answersAgent = onlyMentions ? null : askedAgentId;
  const forPeople = mentionsPeople && !answersAgent;
  const repliedAgentId = mentionsPeople ? answersAgent : (quotedAgentId ?? rootAgentId ?? askedAgentId);
  if (repliedAgentId) continuityAgentId = repliedAgentId;
  const continuityHandle = candidates.find((c) => c.agentId === continuityAgentId)?.handle ?? null;

  const lastTalkedTo =
    continues && !namesPerson && !repliedAgentId && candidates.length >= 2
      ? lastAgentTalkedTo({ message, before, root, quietMs, isCandidate, continuityAgentId, address })
      : null;

  // The channel's own agents: the right hand is never the only agent here, nor a rule's default pick.
  const members = candidates.filter((c) => !c.rightHand);

  const lineOf = (m: HistoryLine): RoutingLine => {
    const names = namesOf(m).map((n) => n.label);
    return {
      author: m.agentHandle ? `@${m.agentHandle}` : (m.userName ?? "someone"),
      body: `${quotedLine({ replyTo: replyOf(m.replyTo) })}${m.body}`,
      ...(names.length > 0 ? { names } : {}),
    };
  };
  // What is decided on, one line per message, and everyone they name. Of `ROUTER_MESSAGE_CHARS` the message takes
  // what it needs and the lines before it, cut like the slice's, fill what is left, newest first, a line break each.
  const ownLine = {
    body: `${isConfidential(message.meta) ? "" : quotedLine(message.meta)}${message.body}`,
    names: namesOf(message).map((n) => n.label),
  };
  const runLines = run.map(lineOf);
  const saidNames = [...new Set([...runLines, ownLine].flatMap((l) => l.names ?? []))];
  const saidLines = [...sliced(null, runLines, ROUTER_MESSAGE_CHARS - ownLine.body.length - runLines.length), ownLine];
  const thread = sliced(
    root ? lineOf(root) : null,
    before
      .filter((m) => age(message, m) <= ROUTER_SLICE.maxAgeMs)
      .reverse()
      .map(lineOf),
  );

  // R5 (ADR 0074, "A message for the agents always gets one"): signs that people are talking among themselves.
  const otherPerson = (userId: string | null | undefined) => !!userId && userId !== message.authorUserId;
  const lastBefore = before.find((m) => m.threadId === message.threadId);
  const quotedAuthor = (message.meta.replyTo as ReplyRef | undefined)?.author;
  const peopleTalking =
    toPerson ||
    (quotedAuthor?.type === "person" && otherPerson(quotedAuthor.id)) ||
    (otherPerson(root?.authorUserId) && history.every((m) => !m.authorAgentId)) ||
    (otherPerson(lastBefore?.authorUserId) &&
      age(message, lastBefore ?? { createdAt: new Date(0) }) <= PEOPLE_WINDOW_MS);
  const saidText = said
    .map((m) => m.body)
    .join(" ")
    .trim();
  // "valeu", "ok", "👍", "ありがとうございます": a few words, no question, little need. No word list, so it holds in
  // every language.
  const isAck = (needsAgent: number) =>
    !hasQuestionMark(saidText) && wordCount(saidText) <= ACK_MAX_WORDS && needsAgent < DEFAULT_NEED;
  const justSpokeId = isCandidate(justSpoke) ? justSpoke : null;
  const talkingWith = repliedAgentId ?? lastTalkedTo ?? justSpokeId;

  // The best placed agent: the step's tie-break, else the top score, then whoever spoke here last, then the oldest.
  const bestPlaced = (scoreOf: (agentId: string) => number, best?: RoutingResult["best"]) => {
    if (best && members.some((c) => c.agentId === best.agentId)) return best.agentId;
    const spokeAt = (agentId: string) => {
      const i = history.findIndex((m) => m.authorAgentId === agentId);
      return i < 0 ? history.length : i;
    };
    const ranked = [...members].sort(
      (a, b) => scoreOf(b.agentId) - scoreOf(a.agentId) || spokeAt(a.agentId) - spokeAt(b.agentId),
    );
    return ranked[0]?.agentId;
  };

  // The agent that answered this person's own previous message in this conversation (the one they mentioned there,
  // else the first to answer), when only agents spoke since. Never one whose last words asked them something: an
  // "ok" there is an answer, not thanks.
  const thankedAgent = () => {
    const here = [
      ...recent.filter((m) => m.threadId === message.threadId),
      ...(root && age(message, root) <= windowMs ? [root] : []),
    ];
    const theirs = here.findIndex((m) => m.authorUserId === message.authorUserId);
    if (theirs < 1) return null;
    const since = here.slice(0, theirs);
    const mentioned = here[theirs]?.mentionedAgentIds.filter(isCandidate) ?? [];
    const agentId = mentioned.length === 1 ? mentioned[0] : here[theirs - 1]?.authorAgentId;
    if (!isCandidate(agentId) || since.some((m) => !m.authorAgentId)) return null;
    if (since.every((m) => m.authorAgentId !== agentId)) return null;
    const lastWords = withRoot.find(
      (m) => m.authorAgentId === agentId && (m === root || m.threadId === message.threadId),
    );
    return lastLineAsks(lastWords?.body) ? null : agentId;
  };

  // The agent asked something in its last words here: what the person says next is an answer, never thanks.
  const askedHere = (agentId: string) => lastLineAsks(conversation.find((m) => m.authorAgentId === agentId)?.body);

  return {
    threadId: message.threadId,
    run,
    before,
    namesOf,
    address,
    namesPerson,
    listed,
    toPerson,
    recent,
    fromOwn,
    continuityAgentId,
    continuityHandle,
    conversation,
    answersAgent,
    forPeople,
    repliedAgentId,
    lastTalkedTo,
    members,
    lineOf,
    saidLines,
    saidNames,
    thread,
    otherPerson,
    peopleTalking,
    saidText,
    hasWords: hasWords(saidText),
    isAck,
    talkingWith,
    bestPlaced,
    thankedAgent,
    askedHere,
    isCandidate,
  };
}

export type Conversation = ReturnType<typeof readConversation>;

/**
 * The agent this person last talked to in this conversation (the channel's main timeline, or this thread with the
 * message it sits under: another thread is another conversation), among two agents or more, not in a reply to an
 * agent and not while speaking to a person. It is the one agent their latest message to an agent went to, within
 * what the router reads (`ROUTER_SLICE`): whom it @mentioned, else the agent the router gave it to once that agent
 * answered or while it is still at work on it (one that passed or failed was never talked to), else, never routed,
 * the first agent that answered it. A message decided with their next one (`continued`) went where that one did; one
 * not decided yet and unanswered leaves it unknown. Newest first, so no other agent was addressed since, and one that
 * went to several agents is nobody's. Within continuity's window it is the agent they are talking to, or none: an
 * agent that spoke since keeps today's follow-ups. None either when they name another agent.
 */
function lastAgentTalkedTo(input: {
  message: RoutedMessage;
  before: HistoryLine[];
  root: HistoryLine | undefined;
  quietMs: number;
  isCandidate: (id: string | null | undefined) => id is string;
  continuityAgentId: string | null;
  address: Nameable[];
}): string | null {
  const { message, root, quietMs, isCandidate } = input;
  const spoke = new Set<string>();
  let answeredBy: string | null = null;
  let newer: HistoryLine | undefined;
  let found: string | null = null;
  for (const m of root ? [...input.before, root] : input.before) {
    if (age(message, m) > ROUTER_SLICE.maxAgeMs) break;
    if (m !== root && m.threadId !== message.threadId) continue;
    const after = newer;
    newer = m;
    if (m.authorAgentId) {
      spoke.add(m.authorAgentId);
      answeredBy = m.authorAgentId;
    }
    if (m.authorUserId !== message.authorUserId) continue;
    // `continuedSoon`'s test: their next message here is theirs too, one the router decides on, within `quietMs`.
    const continued =
      m.routable &&
      after !== undefined &&
      after.authorUserId === m.authorUserId &&
      after.routable &&
      after.threadId === m.threadId &&
      after.createdAt.getTime() - m.createdAt.getTime() <= quietMs;
    if (m.routable && m.routedTo === null && !continued && !answeredBy) break;
    // A default pick (R5) is no talk, or one bad pick would draw every later message to that agent; nor is a pick a
    // coordinator made (ADR 0093, before ADR 0137).
    const byRule =
      m.routedBy === "rule:coordinator" || m.routedBy === DEFAULT_STRATEGY || m.routedBy === ALONE_STRATEGY;
    const routedTo = byRule ? [] : m.routedTo;
    const routed = routedTo?.length === 1 ? routedTo.filter((id) => m.working || spoke.has(id)) : routedTo;
    let to: string[];
    if (m.mentionedAgentIds.length > 0) to = m.mentionedAgentIds;
    else if (routed) to = routed;
    else to = answeredBy && !continued ? [answeredBy] : [];
    if (to.length === 0) continue;
    const [only] = to;
    found = to.length === 1 && isCandidate(only) ? only : null;
    break;
  }
  const otherAgentNamed = input.address.some((n) => n.agent && n.id !== found);
  if ((input.continuityAgentId !== null && input.continuityAgentId !== found) || otherAgentNamed) return null;
  return found;
}
