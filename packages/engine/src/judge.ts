/**
 * Typed judgments about what people write, in any language: the questions and answers (`judge/kinds.ts`), Gyro
 * (`gyro.ts`) and judgments asked together (`group.ts`), the small model (`llm.ts`), a wait and a fallback around a
 * judge (`wrappers.ts`), the product's judgments (`steer.ts`, `permissions.ts`, `mentions.ts`) and a fake for tests
 * (`fake.ts`).
 */
export { createFakeJudge } from "./judge/fake";
export { JUDGE_GROUP_WAIT_MS, JudgeGroup, startJudgmentState } from "./judge/group";
export { createGyroJudge } from "./judge/gyro";
export {
  type Judge,
  type JudgeAnswer,
  type JudgeBox,
  type JudgeCallTags,
  type JudgeImage,
  type JudgeQuestion,
  type JudgeRequest,
  judgeCallOf,
  judgeSeesImages,
  withJudgeCall,
} from "./judge/kinds";
export { createLlmJudge, LLM_JUDGE_TIMEOUT_MS } from "./judge/llm";
export {
  DEEP_MENTION_THRESHOLD,
  DEEP_WAKE_HOP,
  type EveryoneAnswer,
  everyoneShape,
  MENTION_WAKE_THRESHOLD,
  mentionNeedsNothing,
  personMentionAddressees,
} from "./judge/mentions";
export { triesToChangePermissions } from "./judge/permissions";
export {
  ELSEWHERE_SURE,
  STEER_SURE,
  type SteerHandling,
  type SteerInput,
  steerHandling,
  steerJudgment,
} from "./judge/steer";
export { JudgeBudgetError, TURN_END_CHECK_BUDGET_MS, withJudgeBudget, withJudgeFallback } from "./judge/wrappers";
