import { cutText } from "../format";
import type { JudgeAnswer, JudgeQuestion, JudgeRequest } from "./kinds";

/**
 * What a run's start judgments read: the agent, the message and what was said before it. Judgments of one `JudgeGroup`
 * with the same state go to Gyro as one request, so every one that reads these builds them here.
 */
export const startJudgmentState = (input: {
  agent: { name: string; role: string; instructions: string };
  message: string;
  recent: string[];
}) => ({
  agent: { name: input.agent.name, role: input.agent.role, instructions: cutText(input.agent.instructions, 1500) },
  message: cutText(input.message, 2000),
  recent: input.recent.map((line) => cutText(line, 400)).join("\n"),
});

/** How long a grouped judgment waits for the others of its group before it goes alone with those that came. */
export const JUDGE_GROUP_WAIT_MS = 100;

type Answers = Record<string, JudgeAnswer>;
type Send = (request: JudgeRequest) => Promise<Answers>;

interface Member {
  request: JudgeRequest;
  resolve(answers: Answers): void;
  reject(error: unknown): void;
}

/** A member's question ids under its kind, in the group's one request. */
const groupedId = (kind: string, id: string) => `${kind}__${id}`;

/** Whether `state` agrees with what the group's shared state already holds. */
const agrees = (shared: Record<string, unknown>, state: Record<string, unknown>) =>
  Object.entries(state).every(
    ([key, value]) => !(key in shared) || JSON.stringify(shared[key]) === JSON.stringify(value),
  );

/** The members' shared state, and those that go together (the ones whose state disagrees go alone). */
function sharedState(members: Member[], send: Send) {
  const state: Record<string, unknown> = {};
  const together: Member[] = [];
  for (const member of members) {
    if (!agrees(state, member.request.state)) {
      send(member.request).then(member.resolve, member.reject);
      continue;
    }
    Object.assign(state, member.request.state);
    together.push(member);
  }
  return { state, together };
}

/** One request for every member: each member's questions under its kind, the longest wait any of them asked. */
function groupRequest(together: Member[], state: Record<string, unknown>): JudgeRequest {
  const first = (together[0] as Member).request;
  const questions: Record<string, JudgeQuestion> = {};
  for (const { request } of together) {
    for (const [id, question] of Object.entries(request.questions)) questions[groupedId(request.kind, id)] = question;
  }
  const waits = together.map(({ request }) => request.timeoutMs).filter((wait): wait is number => wait !== undefined);
  return {
    orgId: first.orgId,
    agentId: first.agentId,
    runId: first.runId,
    kind: together.map(({ request }) => request.kind).join("+"),
    state,
    questions,
    ...(waits.length > 0 ? { timeoutMs: Math.max(...waits) } : {}),
  };
}

/** Each member's own answers out of the group's. */
function hand(together: Member[], answers: Answers) {
  for (const { request, resolve } of together) {
    const own: Answers = {};
    for (const id of Object.keys(request.questions)) {
      const answer = answers[groupedId(request.kind, id)];
      if (answer) own[id] = answer;
    }
    resolve(own);
  }
}

/**
 * Judgments asked together (a run's start: `auto_model`, `agent_status`, `tool_groups`): Gyro answers them in one
 * request, each judgment's questions under its kind, so one round trip and one copy of the shared state serve them all.
 * Each waits for the kinds still expected, at most `waitMs`; one asked after the group went goes alone, and a kind
 * that won't be asked after all is `skip`ped so nobody waits for it. A member whose state disagrees with the others'
 * goes alone. When the request fails, each member fails and takes its own fallback. Other judges ignore the group.
 */
export class JudgeGroup {
  private readonly expected: Set<string>;
  private members: Member[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private send: Send | null = null;

  constructor(
    kinds: Iterable<string>,
    private readonly waitMs = JUDGE_GROUP_WAIT_MS,
  ) {
    this.expected = new Set(kinds);
  }

  /** `kind` won't be asked in this group: the others stop waiting for it. */
  skip(kind: string) {
    this.expected.delete(kind);
    if (this.expected.size === 0 && this.members.length > 0) this.flush();
  }

  join(request: JudgeRequest, send: Send): Promise<Answers> {
    // Not expected (any more): it goes alone.
    if (!this.expected.delete(request.kind)) return send(request);
    this.send ??= send;
    const answers = new Promise<Answers>((resolve, reject) => {
      this.members.push({ request, resolve, reject });
    });
    if (this.expected.size === 0) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), this.waitMs);
    return answers;
  }

  private flush() {
    clearTimeout(this.timer);
    this.expected.clear();
    const send = this.send;
    const members = this.members;
    this.members = [];
    if (!send) return;
    const { state, together } = sharedState(members, send);
    // One label per set of kinds in the usage rows, whatever order they joined in.
    together.sort((a, b) => a.request.kind.localeCompare(b.request.kind));
    const [first] = together;
    if (!first) return;
    if (together.length === 1) {
      send(first.request).then(first.resolve, first.reject);
      return;
    }
    send(groupRequest(together, state)).then(
      (answers) => hand(together, answers),
      (error: unknown) => {
        for (const member of together) member.reject(error);
      },
    );
  }
}
