import { cutText } from "../format";
import type { Judge, JudgeQuestion } from "./kinds";

/**
 * At or past this probability that an agent's @mention plainly asks the agent it names to do something (1 − what
 * `mentionNeedsNothing` answers), the mention wakes it (ADR 0089 addendum 2026-11-10; `ROUTER_MENTION_THRESHOLD`). A
 * mention in an agent's message is credit or a reference unless it plainly asks: a needless wake is rarely a quiet
 * `pass`, the woken agent answers the person a second time or corrects the first in public, and its own mention
 * wakes that one back. Agents ask each other with `ask_agent` and hand work with `tell_agent`, which come back by
 * themselves, so an unsure judge leaves the agent asleep.
 */
export const MENTION_WAKE_THRESHOLD = 0.6;

/**
 * The bar for a wake `DEEP_WAKE_HOP` or more links down a chain of agents when the woken agent's computer already
 * has runs waiting for room (ADR 0032 "Calm wakes"): there a needless wake costs everyone's turn, not just one.
 */
export const DEEP_MENTION_THRESHOLD = 0.85;
export const DEEP_WAKE_HOP = 4;

/**
 * An agent's message @mentions other agents: for each, does it leave that agent nothing to do (ADR 0089, addendum
 * 2026-11-10)? A mention is credit or a reference: a name, a source, what the agent did, said, sent or was asked
 * ("via @x", "the numbers are from @x", "I asked @x"), agreement, a correction, a thanks, a plan to ask it later.
 * Only a message that plainly asks the agent itself to do or answer something now needs it (a request, a task, a
 * question to it, work handed to it), or one that answers the agent's own question. `answering`: the message it
 * answers. Probability per agent id, in any language; who wakes is `jobs.ts`'s.
 */
export async function mentionNeedsNothing(
  judge: Judge,
  input: {
    orgId: string;
    /** The agent that wrote it: the judgment is recorded on its usage. */
    agentId?: string | null;
    body: string;
    author: string;
    answering?: { from: string; text: string } | null;
    targets: { agentId: string; handle: string; name: string; role: string | null }[];
  },
): Promise<Map<string, number>> {
  if (input.targets.length === 0) return new Map();
  const questions: Record<string, JudgeQuestion> = {};
  input.targets.forEach((t, i) => {
    questions[`nothing_${i}`] = {
      type: "noul",
      instructions: {
        agent: { handle: `@${t.handle}`, name: t.name, role: t.role },
        question:
          "Does `message` leave `agent` nothing to do, so `agent` can ignore it? A mention of an agent in another agent's message is credit or a reference, not a request: it needs `agent` only when it plainly asks `agent` itself to do or answer something now, or answers a question `agent` asked it. Naming it, citing it as the source of a number or a fact, saying what it did, said, sent, has or was asked, agreeing with it, correcting it, thanking it, reporting to people, or saying the author will ask it later asks nothing of it. `answering` is the message it replies to, when there is one.",
      },
      criteria: {
        true: "Nothing for the agent: it credits, cites or names the agent ('via @agent', 'the numbers are from @agent', 'I asked @agent', '@agent sent me the report', 'as @agent said', '@agent already deployed'), agrees with it or corrects it, thanks it, acknowledges or signs off, even addressed to it, tells a person to talk to it, or says the author will ask it something later ('I'll ask @agent to review it', 'want me to ask @agent?').",
        false:
          "It plainly asks the agent itself to do or answer something now: a request, a task, an assignment or a question addressed to it ('@agent, can you pull today's costs?', '@agent please review #12'), work handed to it to take on ('@agent, here is the handover: it's yours from here'), or the answer to a question the agent asked it (`answering` is that agent's question).",
      },
    };
  });
  const answers = await judge.ask({
    orgId: input.orgId,
    agentId: input.agentId ?? null,
    kind: "mention_needs_nothing",
    state: {
      message: { from: input.author, from_an_agent: true, text: cutText(input.body, 4000) },
      ...(input.answering
        ? { answering: { from: input.answering.from, text: cutText(input.answering.text, 1000) } }
        : {}),
    },
    questions,
  });
  return new Map(input.targets.map((t, i) => [t.agentId, answers[`nothing_${i}`]?.noul ?? 0]));
}

/**
 * A person's message @mentions several agents: for each, is the person asking
 * that agent to act or answer now (an addressee), or only naming it as part
 * of the request ("@argo, when an error comes in, ask @alya to analyze it":
 * Argo acts, Alya is referenced)? Probability per agent id. Policy (who gets
 * a run, the fail-open default) stays in `messages.ts`.
 */
export async function personMentionAddressees(
  judge: Judge,
  input: {
    orgId: string;
    body: string;
    author: string;
    targets: { agentId: string; handle: string; name: string; role: string | null }[];
  },
): Promise<Map<string, number>> {
  if (input.targets.length === 0) return new Map();
  const questions: Record<string, JudgeQuestion> = {};
  input.targets.forEach((t, i) => {
    questions[`acts_${i}`] = {
      type: "noul",
      instructions: {
        agent: { handle: `@${t.handle}`, name: t.name, role: t.role },
        question:
          'A person wrote `message`, which mentions several agents. Is the person asking `agent` itself to do something or to answer something now? No when `agent` is only part of what another agent is asked to do ("@x, ask @agent to…", "@x, when it happens have @agent review it"), or is only named, quoted or referred to.',
      },
      criteria: {
        true: "The person speaks to this agent: it should act or reply now.",
        false: "This agent is only referenced: another agent is asked to involve it later, or it is just named.",
      },
    };
  });
  const answers = await judge.ask({
    orgId: input.orgId,
    kind: "mention_addressees",
    state: {
      message: { from: input.author, from_a_person: true, text: cutText(input.body, 4000) },
      mentioned_agents: input.targets.map((t) => `@${t.handle}`),
    },
    questions,
  });
  return new Map(input.targets.map((t, i) => [t.agentId, answers[`acts_${i}`]?.noul ?? 0]));
}

/** How the room should answer a person's mention of everyone (`everyoneShape`). */
export type EveryoneAnswer = "one" | "each" | "none";

/**
 * A person's message mentions everyone (@todos): does one answer serve the room (a team rule, a question with one
 * answer, a task), does each agent have its own answer ("say your name", "what's your usage"), or does it ask
 * nothing of the agents (an announcement, a greeting)? Also which agent is best placed to give the one answer.
 * Policy (who runs, the fail-open default) stays in `messages.ts`.
 */
export async function everyoneShape(
  judge: Judge,
  input: {
    orgId: string;
    body: string;
    author: string;
    targets: { agentId: string; handle: string; name: string; role: string | null }[];
  },
): Promise<{ answer: EveryoneAnswer | null; best: string | null }> {
  const criteria: Record<string, string> = {};
  for (const t of input.targets) criteria[t.handle] = `${t.name}${t.role ? `, ${t.role}` : ""}`;
  const answers = await judge.ask({
    orgId: input.orgId,
    kind: "everyone_shape",
    state: {
      message: { from: input.author, from_a_person: true, mentions_everyone: true, text: cutText(input.body, 4000) },
      agents_here: input.targets.map((t) => `@${t.handle}`),
    },
    questions: {
      answer: {
        type: "choice",
        instructions:
          "A person wrote `message` to everyone in the conversation (@everyone), people and AI agents. How should the agents answer it?",
        criteria: {
          one: "One answer serves everyone, so one agent answers for all: a rule or preference for all the agents, a question with one answer, a task or request one agent can do.",
          each: "Each agent has its own answer about itself, so every agent answers: its name, its own usage or limit, its own status or opinion.",
          none: "It asks nothing of the agents: an announcement, news, a greeting or something for the people here.",
        },
      },
      ...(input.targets.length > 1
        ? {
            best: {
              type: "choice" as const,
              instructions: "Which agent is best placed to answer `message` for all the agents?",
              criteria,
            },
          }
        : {}),
    },
  });
  const answer = answers.answer?.choice;
  const best =
    input.targets.length === 1 ? input.targets[0] : input.targets.find((t) => t.handle === answers.best?.choice);
  return {
    answer: answer === "one" || answer === "each" || answer === "none" ? answer : null,
    best: best?.agentId ?? null,
  };
}
