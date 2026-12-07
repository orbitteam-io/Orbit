import { cutText } from "../format";
import type { Judge, JudgeQuestion } from "../judge";
import { STUCK, type StepPrint, type StuckSign } from "./kinds";

/** What repeats, in the words the judge reads. */
const REPEATED = new Map<StuckSign, string>([
  ["same_call", `the same call with the same input, ${STUCK.sameCall} times in a row`],
  ["same_error", `the same error, ${STUCK.sameError} times`],
  ["failing", `${STUCK.failing} steps in a row whose calls all failed`],
  ["nothing_new", `${STUCK.nothingNew} steps in a row that only repeated earlier calls and got the same back`],
]);

export const STUCK_QUESTION: JudgeQuestion = {
  type: "noul",
  instructions:
    "An AI agent is working on `request` by calling tools. `steps` are its latest calls, oldest first: each tool, its input, the start of what came back, and `failed` when it failed. `repeated` is what repeats in them. Is the agent stuck, going around in circles instead of getting closer to done?",
  criteria: {
    true: "Stuck: it repeats calls that fail or change nothing, tries variations that end the same way, or keeps getting what it already has, with nothing new to show for it.",
    false:
      "Making progress: its calls move the work forward (the next page or item, a new place, a change that gets a different result), or it checks on something still under way that should change on its own (a build, a job, a page that is loading).",
  },
};

/** The repetition decides when no judge answers. */
const STRUCTURAL = { stuck: true, by: "structural" } as const;

/**
 * Whether a run whose steps repeat is stuck: one judge question (usage recorded with the run, as every judgment),
 * and the repetition itself when there is no judge or it can't answer (`by: "structural"`).
 */
export async function isStuck(
  judge: Judge | undefined,
  input: { orgId: string; agentId: string; runId: string; request: string; sign: StuckSign; steps: StepPrint[] },
): Promise<{ stuck: boolean; by: string }> {
  if (!judge) return { ...STRUCTURAL };
  try {
    const answers = await judge.ask({
      orgId: input.orgId,
      agentId: input.agentId,
      runId: input.runId,
      kind: "stuck_run",
      state: {
        request: cutText(input.request, 1000),
        repeated: REPEATED.get(input.sign),
        steps: input.steps.flatMap((step) => step.said),
      },
      questions: { stuck: STUCK_QUESTION },
    });
    return { stuck: (answers.stuck?.noul ?? 0) >= STUCK.verdict, by: judge.name };
  } catch {
    return { ...STRUCTURAL };
  }
}
