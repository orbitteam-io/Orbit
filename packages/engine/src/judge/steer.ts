import { cutText } from "../format";
import type { Judge } from "./kinds";

/**
 * How an agent at work takes a message the person it works for sends meanwhile (`steerHandling`). `elsewhere`: in a
 * conversation others share, the message isn't for the agent at all.
 */
export type SteerHandling = "stop" | "interrupt" | "add" | "answer" | "queue" | "elsewhere";

/** How likely a way must be for the agent to take it: below, the message is read at the next pause (`add`). */
export const STEER_SURE = 0.6;

const STEER_CRITERIA: Record<Exclude<SteerHandling, "elsewhere">, string> = {
  stop: "Stop and drop the task: the message only tells the agent to stop, cancel or forget the task ('para', 'deixa', 'cancela'), asking for nothing else.",
  interrupt:
    "Stop at once and read the message, because going on as it is would waste work or something can't wait: it corrects or changes the task in progress (another target, file, period, recipient, branch or approach; a mistake pointed out), drops it for something else, or reports an urgent problem.",
  add: "Keep working and fold the message in at the next pause: it adds a detail, an item, a preference or information to the same task, and what was done so far stays good.",
  answer:
    "Answer right away in a short reply and keep working: a greeting, thanks, small talk, a question about how the task is going (status, progress, time left, whether it got access), or a quick question it can answer from what it knows.",
  queue:
    "Finish the task first, then do this: a new, separate piece of work, not part of the task in progress, and not urgent.",
};

/**
 * In a channel other people and agents share, a message written while the agent works may be for one of them (ADR
 * 0112 addendum of 2026-11-19): the person who asked turns to a colleague, or people talk among themselves.
 */
const ELSEWHERE_CRITERION =
  "Not for the agent: it talks to someone else in the channel (another person or another agent, by name or @), or people are just talking among themselves; it asks the agent nothing and adds nothing to its task.";

/**
 * How sure the judge must be that a message isn't for the agent: below, the agent reads it (`add`), as before. Above
 * `STEER_SURE`: a follow-up of theirs the agent never reads costs more than a line it reads and leaves.
 */
export const ELSEWHERE_SURE = 0.75;

/**
 * A message a person sent an agent while it works on a task for them (ADR 0112 addendum): how the agent takes it.
 * `stop` drops the task; `interrupt` reads it now (a correction that makes going on a waste, an urgent problem); `add`
 * folds it in at the next pause, as before; `answer` gets a short reply now while the work goes on (a greeting, a
 * question about the work); `queue` waits for the task to end and gets a run of its own (a separate request);
 * `elsewhere`, only asked where others share the conversation (`shared`), isn't for the agent at all: the task never
 * reads it and the router decides who answers it (ADR 0112 addendum of 2026-11-19). One judgment, in any language; a
 * way less likely than `STEER_SURE` (`ELSEWHERE_SURE` for `elsewhere`) is `add`. `task`: what the agent works on (its
 * request), null when unknown. Never asked for a run of a confidential thread (`refuseConfidential`): it throws.
 */
export async function steerHandling(judge: Judge, input: SteerInput): Promise<SteerHandling> {
  return (await steerJudgment(judge, input)).handling;
}

export interface SteerInput {
  orgId: string;
  text: string;
  agentName: string;
  task: string | null;
  agentId?: string;
  runId?: string;
  /**
   * Written in a channel others share, without @mentioning the agent: it may be for someone else (`elsewhere`).
   * `fromAsker`: its writer is the person who asked for the task.
   */
  shared?: { fromAsker: boolean };
}

/** The question's words: who wrote the message and what the agent is doing. */
function steerInstructions(input: SteerInput): string {
  if (input.shared) {
    const task = input.task ? "`task_in_progress`, which a person asked for" : "a task a person asked for";
    return `\`agent\` is an AI teammate in a team chat channel that other people and agents share. It is in the middle of ${task}, and \`message\` was just written in the channel (\`written_by\`) while it works. How should the agent handle \`message\`?`;
  }
  return input.task
    ? "`agent` is an AI teammate in a team chat. It is in the middle of `task_in_progress`, which the person asked for, and that person just sent `message` while it works. How should the agent handle `message`?"
    : "`agent` is an AI teammate in a team chat, in the middle of a task the person asked for, and that person just sent `message` while it works. How should the agent handle `message`?";
}

/** What the judgment reads: the agent, its task (or that it has one), who wrote, and the message. */
function steerState(input: SteerInput, text: string): Record<string, unknown> {
  const shared = input.shared;
  return {
    agent: input.agentName,
    ...(input.task ? { task_in_progress: cutText(input.task, 1500) } : { agent_is_working_on_a_task: true }),
    ...(shared
      ? { written_by: shared.fromAsker ? "the person who asked for the task" : "someone else in the channel" }
      : {}),
    message: cutText(text, 2000),
  };
}

/**
 * `steerHandling` with whether the judge chose that way itself (`sure`): an `add` that only stands for a judge that
 * wasn't sure, or gave no answer, is not one.
 */
export async function steerJudgment(
  judge: Judge,
  input: SteerInput,
): Promise<{ handling: SteerHandling; sure: boolean }> {
  const unsure = { handling: "add" as const, sure: false };
  const text = input.text.trim();
  if (!text) return unsure;
  const criteria: Record<string, string> = input.shared
    ? { ...STEER_CRITERIA, elsewhere: ELSEWHERE_CRITERION }
    : { ...STEER_CRITERIA };
  const answers = await judge.ask({
    orgId: input.orgId,
    agentId: input.agentId,
    runId: input.runId,
    kind: "steer_triage",
    state: steerState(input, text),
    questions: { handling: { type: "choice", instructions: steerInstructions(input), criteria } },
  });
  const answer = answers.handling;
  const way = Object.keys(criteria).find((option) => option === answer?.choice) as SteerHandling | undefined;
  if (!way) return unsure;
  const bar = way === "elsewhere" ? ELSEWHERE_SURE : STEER_SURE;
  return (answer?.probabilities?.[way] ?? 1) >= bar ? { handling: way, sure: true } : unsure;
}
