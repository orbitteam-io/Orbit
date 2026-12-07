import { cutText } from "../format";
import { asksAddressee, ROUTER_MESSAGE_CHARS, type RoutingInput, SOCIAL_REACTIONS, SPOKEN_TO } from "../router";

/** The answer that names no agent, in each Choice. */
export const NONE = "none";

// The questions are in English, the language Gyro learned first; the conversation goes in as it was written.

/**
 * How to read the state and whom a message is for, the small model's rules too (`ROUTER_SYSTEM`). Made on each call:
 * loading `router.ts` loads this module before `SPOKEN_TO` exists (router.ts → messages.ts → judge.ts → here).
 */
const whoFor = () =>
  `People are written by name, agents as @handle, and \`names\` lists who a message names, by @ or by name. \`latest_message\` may hold a few messages the same person sent in a row, one per line: they are one message. Messages a person sends in a row continue the same address: after "boa tarde walter", "como está hoje" is still for Walter. A message to a person, by @ or by name, is for that person, not for an agent. Greetings and small talk between people get no agent. When \`alone_with\` names an agent, the author is the only person in the channel with it: what they write to the room is for it. ${SPOKEN_TO}`;

/** Who mostly talks to whom (ADR 0159): in a personal workspace, the person talks to their agents. */
const TEAM_CHAT = "People in a team chat mostly talk among themselves";
const PERSONAL_CHAT =
  "Here one person (and maybe their family) mostly talks to their agents, though family members may also talk among themselves";

type Candidate = RoutingInput["candidates"][number];

/** An agent as the state shows it. */
const agentCard = (agent: Candidate) => ({
  handle: `@${agent.handle}`,
  name: agent.name,
  role: agent.role || null,
  about: agent.about || null,
  can: agent.can ?? null,
});

/** The conversation as Gyro reads it: the channel, the messages before, the one to route and the agents here. */
export function gyroState(input: RoutingInput) {
  return {
    channel: { name: input.channel.name, topic: input.channel.topic || null, direct_message: false },
    recent_messages: input.thread.map((line) => ({ from: line.author, names: line.names ?? [], text: line.body })),
    latest_message: {
      from: input.message.author,
      names: input.message.names ?? [],
      text: cutText(input.message.body, ROUTER_MESSAGE_CHARS),
    },
    agent_just_talking: input.continuityHandle ? `@${input.continuityHandle}` : null,
    alone_with: input.aloneWith ? `@${input.aloneWith}` : null,
    agents_in_channel: input.candidates.map(agentCard),
  };
}

/** How the best-placed Choice describes an agent. */
const bestCriterion = (agent: Candidate) =>
  `${agent.name}${agent.role ? `, ${agent.role}` : ""}${agent.about ? `: ${cutText(agent.about, 200)}` : ""}${agent.can ? ` (can use: ${agent.can})` : ""}`;

/**
 * The questions asked at once: whether any agent should answer, one Noul per agent, whether it was already answered
 * (with messages before it), with two agents or more whether it is for each of them and a Choice of the best placed
 * (which also breaks ties), for a person's message whom it speaks to (`asksAddressee`), and whether it is only social.
 */
export function gyroQuestions(input: RoutingInput): Record<string, unknown> {
  const questions: Record<string, unknown> = {
    needs_agent: {
      type: "noul",
      instructions: `Should any AI agent reply to \`latest_message\`? ${whoFor()} ${input.personal ? PERSONAL_CHAT : TEAM_CHAT}: an agent should reply only when the message speaks to an agent (by @, by name or by its role), asks the agents or anyone something an agent can help with ("does anyone know…", "alguém sabe…"), speaks to the agents as a group, or continues a conversation with an agent. Also yes when the person insists or complains that nobody answered ("alô???", "ninguém vai responder?", a greeting again after nobody answered the first): they want an agent's reply. Otherwise, when unsure, no.`,
      criteria: {
        true: "The message is for an agent or needs an agent's answer, or the person insists that nobody answered.",
        false: "People talking to each other, or unclear; no agent should interrupt.",
      },
    },
  };
  input.candidates.forEach((agent, index) => {
    questions[`agent_${index}`] = {
      type: "noul",
      instructions: {
        agent: agentCard(agent),
        question: `Should \`agent\` reply to \`latest_message\`? ${whoFor()} Yes when the message speaks to this agent, even when what it asks needs another agent: it can ask that one. When it speaks to no agent in particular, yes when it asks this agent or anyone something its role and what it \`can\` do cover, or follows up on a conversation this agent was just part of (see \`agent_just_talking\`). Also yes when it speaks to all the agents or the whole room ("everyone", "all of you", "gente", "vocês", "agentes") and each one has its own answer about itself (its name, its own usage limit, its status): then every agent should reply. No when it speaks to another agent, even when it names this one as someone to ask, involve or hand over to; when it is for a person; when it is a greeting or small talk not to this agent; and when it speaks to no agent in particular and this agent can't actually help with it, or it is about an app or tool (Sentry, GitHub, the Drive…) that is not in its \`can\`: it has no access to it.`,
      },
      criteria: {
        true: "This agent should answer (alone, or along with the others when the message is for all of them).",
        false: "This agent should stay quiet.",
      },
    };
  });
  if (input.thread.length > 0) {
    questions.already_answered = {
      type: "noul",
      instructions:
        "Has an AI agent in `recent_messages` already answered what `latest_message` asks, so another agent's answer would just repeat it?",
      criteria: {
        true: "An agent already answered this; a second answer would be a duplicate.",
        false: "It is a new question or request that nobody answered yet.",
      },
    };
  }
  if (input.candidates.length >= 2) {
    questions.for_everyone = {
      type: "noul",
      instructions:
        'Does `latest_message` speak to all the agents (or the whole room: "everyone", "all of you", "gente", "vocês", "agentes") so that each one should give its own answer about itself (its name, its own usage limit, its status)? A question or task with one answer (a number, a report, a fix) is for one agent, even when several could do it. Something they share (the workspace computer, a repo, the team numbers) has one answer, even when the message says "our" or comes right after a question to each of them.',
      criteria: {
        true: "Every agent should answer for itself.",
        false: "One answer is enough: one agent should take it.",
      },
    };
    const best: Record<string, string> = {};
    for (const agent of input.candidates) best[agent.handle] = bestCriterion(agent);
    best[NONE] = "No agent should reply.";
    questions.best_agent = {
      type: "choice",
      instructions: `Which agent is best placed to reply to \`latest_message\`? ${whoFor()}`,
      criteria: best,
    };
  }
  if (asksAddressee(input)) {
    const spokenTo: Record<string, string> = {};
    for (const agent of input.candidates) {
      spokenTo[agent.handle] = `${agent.name} (@${agent.handle})${agent.role ? `, ${agent.role}` : ""}`;
    }
    spokenTo[NONE] = "No agent in particular.";
    questions.addressee = {
      type: "choice",
      instructions: `Which agent does \`latest_message\` speak to? ${whoFor()} The agent the person was just talking to is \`agent_just_talking\`. \`${NONE}\` when it speaks to no agent in particular: to a person, to anyone, to all the agents, or a follow-up that names nobody.`,
      criteria: spokenTo,
    };
  }
  if (input.authorUserId !== null) {
    questions.social = {
      type: "choice",
      instructions: `Is \`latest_message\` purely social, needing no real answer, and which emoji fits it as a reaction? ${whoFor()} \`${NONE}\` when it asks or says anything that needs an answer, or the person wants an actual reply: they insist, or complain that nobody answered ("alô???", "ninguém vai responder?", a greeting again after nobody answered the first).`,
      criteria: { ...SOCIAL_REACTIONS, [NONE]: "Needs a real answer, or isn't social." },
    };
  }
  return questions;
}
