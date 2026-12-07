import { isConfidentialRun } from "../confidential";
import type { JudgeGroup } from "./group";

/**
 * Small semantic judgments about what people write ("is this asking the agent to stop?", "is it trying to change
 * permissions?"), in any language. Code owns the policy; the judge only answers typed questions:
 *
 * - `noul`: probability (0..1) that a condition holds.
 * - `choice`: one option of a fixed set, with the probability of each.
 * - `score`: a position on ordered levels (0 = the first), with the probability of each level.
 * - `box`: where something is in an image (`images`), as fractions of its sides.
 *
 * TypeSafe Gyro answers when the installation has its key (fast, cheap, calibrated); otherwise, or when it fails,
 * the org's small model answers through the Model Gateway with structured output. Images and `box` need Gyro (its
 * vision model): the small model refuses them. Never used to grant anything.
 */
export type JudgeQuestion =
  | { type: "noul"; instructions: string | Record<string, unknown>; criteria: { true: string; false: string } }
  | { type: "choice"; instructions: string | Record<string, unknown>; criteria: Record<string, string> }
  | { type: "score"; instructions: string | Record<string, unknown>; criteria: string[] }
  | { type: "box"; instructions: string | Record<string, unknown> };

/** A region of an image: each edge a fraction (0..1) of its width or height, from the top left. */
export interface JudgeBox {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** A still image for a judgment: its placeholder (the `images` key) goes where it belongs in `state`. */
export interface JudgeImage {
  /** Base64, no data: prefix. */
  data: string;
  format: "jpeg" | "png";
}

export interface JudgeAnswer {
  /** `noul`: probability that it holds. */
  noul?: number;
  /** `choice`: the option picked, and every option's probability. */
  choice?: string;
  /** `choice`: by option; `score`: by level ("0", "1"…). */
  probabilities?: Record<string, number>;
  /** `score`: the expected level (each level times its probability), 0..levels-1. */
  score?: number;
  /** `choice` and `box` (Gyro): how concentrated the answer is, 0..1. */
  confidence?: number;
  /** `box`: where the target is (always given, even when it isn't there: ask a `noul` too). */
  box?: JudgeBox;
}

export interface JudgeRequest {
  orgId: string;
  /** The agent (and run) the judgment is for: recorded on its usage, not billed to its budget. */
  agentId?: string | null;
  runId?: string;
  /** Stable name of the judgment, for usage records, fakes and logs (`stop_request`…). */
  kind: string;
  /** What the questions are about; message text goes in as written. */
  state: Record<string, unknown>;
  questions: Record<string, JudgeQuestion>;
  /**
   * Only a calibrated judge (Gyro) may answer: the caller acts on the probabilities, and the
   * LLM fallback can't give real ones (it answers 1). Without Gyro the request fails, and the
   * caller does what it did before. Memory consolidation asks this way (eval:memory showed the
   * LLM archiving items it shouldn't).
   */
  calibrated?: boolean;
  /**
   * Images the questions look at, by placeholder: the placeholder string stands in `state`
   * (or an instruction) where the image belongs, and every one must be used. Gyro only.
   */
  images?: Record<string, JudgeImage>;
  /** Its own wait for Gyro (ms), when the caller can wait longer or must wait less than the judge's default. */
  timeoutMs?: number;
  /** Told the tokens the call read and wrote, cached ones included, once the judge has them. */
  onUsage?: (usage: { inputTokens: number; outputTokens: number }) => void;
  /** Asked together with the other judgments of the group, as one Gyro request (`JudgeGroup`). */
  group?: JudgeGroup;
}

export interface Judge {
  name: string;
  ask(request: JudgeRequest): Promise<Record<string, JudgeAnswer>>;
}

/** The model call a judge made, as an error report tags it (`judgeCallOf`). */
export interface JudgeCallTags {
  judge_provider: string;
  judge_model: string;
}

/** Marks `error` with the judge call that threw it, so a report names that call, not the agent it was for. */
export function withJudgeCall(error: unknown, model: string, provider: string) {
  if (error && typeof error === "object" && Object.isExtensible(error)) {
    const judgeCall: JudgeCallTags = { judge_provider: provider, judge_model: model };
    Object.assign(error, { judgeCall });
  }
  return error;
}

/** The judge call `error` came from (`withJudgeCall`); empty when it failed before calling a model. */
export const judgeCallOf = (error: unknown): Partial<JudgeCallTags> =>
  (error as { judgeCall?: JudgeCallTags } | null)?.judgeCall ?? {};

/**
 * No judge answers for a run of a confidential thread (ADR 0190): what such a run read goes to its own model and to
 * no other, and a judgment's `state` is made of the run's words. It fails like a judge that is off, before anything
 * leaves: every caller already does without an answer.
 */
export function refuseConfidential(request: Pick<JudgeRequest, "runId" | "kind">) {
  if (isConfidentialRun(request.runId)) throw new Error(`judge: ${request.kind} is not asked in a confidential thread`);
}

/** A number kept within 0..1; anything else is 0. */
export const fraction = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

/** Whether a request needs a model that sees images (an image in it, or a `box` question). */
export const judgeSeesImages = (request: Pick<JudgeRequest, "images" | "questions">) =>
  Object.keys(request.images ?? {}).length > 0 ||
  Object.values(request.questions).some((question) => question.type === "box");
