import {
  fraction,
  type Judge,
  type JudgeAnswer,
  type JudgeQuestion,
  type JudgeRequest,
  refuseConfidential,
} from "./kinds";

/** What a test's `answer` gives for one question: a number, an option, a whole answer, or nothing (the default). */
type FakeGiven = number | string | JudgeAnswer | undefined;

/** One question's answer from what the test gave. A whole answer of another type (a Choice's, a Box's) says nothing to a Noul. */
function fakeAnswer(question: JudgeQuestion, given: FakeGiven | null): JudgeAnswer {
  if (given !== null && typeof given === "object" && (question.type !== "noul" || "noul" in given)) return given;
  switch (question.type) {
    case "noul":
      return { noul: fraction(typeof given === "number" ? given : 0) };
    case "box":
      return { box: { top: 0, bottom: 0, left: 0, right: 0 }, confidence: 0 };
    case "score": {
      const score = typeof given === "number" ? given : 0;
      return { score, probabilities: { [String(Math.round(score))]: 1 } };
    }
    default: {
      const choice = typeof given === "string" ? given : undefined;
      return { choice, probabilities: choice ? { [choice]: 1 } : {} };
    }
  }
}

/**
 * For tests: answers from `answer(kind, questionId, state, question)` (default: every Noul 0, no Choice picked, level
 * 0, a box at the top left). A whole `JudgeAnswer` is passed through (spread probabilities, a box) when it fits the
 * question. Never calls a model. An agent's @mention needs nothing from the agent it names unless `answer` says
 * otherwise (`mention_needs_nothing` 1), so a canned reply that names an agent wakes nobody by accident.
 */
export function createFakeJudge(
  answer?: (
    kind: string,
    questionId: string,
    state: Record<string, unknown>,
    question: JudgeQuestion,
    request: JudgeRequest,
  ) => number | string | JudgeAnswer | undefined,
): Judge & { calls: JudgeRequest[] } {
  const calls: JudgeRequest[] = [];
  return {
    name: "fake",
    calls,
    async ask(request) {
      refuseConfidential(request);
      calls.push(request);
      const answers: Record<string, JudgeAnswer> = {};
      for (const [id, question] of Object.entries(request.questions)) {
        const given =
          answer?.(request.kind, id, request.state, question, request) ??
          (request.kind === "mention_needs_nothing" ? 1 : undefined);
        answers[id] = fakeAnswer(question, given);
      }
      return answers;
    },
  };
}
