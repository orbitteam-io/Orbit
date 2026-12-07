import { caches } from "../cache";
import { sha256 } from "../crypto";
import type { ModelGateway } from "../gateway";
import { callGyro, type GyroKeySource } from "../gyro-key";
import { gyroCostOf } from "../router-gyro";
import {
  fraction,
  type Judge,
  type JudgeAnswer,
  type JudgeBox,
  type JudgeQuestion,
  type JudgeRequest,
  judgeSeesImages,
  refuseConfidential,
  withJudgeCall,
} from "./kinds";

const TEXT_MODEL = "jev-latest";
/** Images are a preview feature there. */
const VISION_MODEL = "jev-preview";
const TEXT_TIMEOUT_MS = 2000;
/** Images make a request bigger and slower. */
const VISION_TIMEOUT_MS = 6000;

/** A box Gyro gave, each edge within 0..1 and never before its opposite edge. */
function boxOf(value: unknown): JudgeBox {
  const edges = (value ?? {}) as Partial<Record<keyof JudgeBox, unknown>>;
  const top = fraction(edges.top);
  const left = fraction(edges.left);
  return { top, left, bottom: Math.max(top, fraction(edges.bottom)), right: Math.max(left, fraction(edges.right)) };
}

/** One question's answer as Gyro gave it, read for the question's type. */
function answerFor(question: JudgeQuestion, given: JudgeAnswer | undefined): JudgeAnswer {
  const confidence = typeof given?.confidence === "number" ? { confidence: fraction(given.confidence) } : {};
  switch (question.type) {
    case "noul":
      return { noul: fraction(given?.noul) };
    case "box":
      return { box: boxOf(given?.box), ...confidence };
    case "score": {
      const top = question.criteria.length - 1;
      const score = typeof given?.score === "number" ? Math.min(top, Math.max(0, given.score)) : 0;
      return { score, probabilities: given?.probabilities ?? {}, ...confidence };
    }
    default:
      return {
        choice: typeof given?.choice === "string" ? given.choice : undefined,
        probabilities: given?.probabilities ?? {},
        ...confidence,
      };
  }
}

interface GyroBody {
  model?: string;
  answers?: Record<string, JudgeAnswer>;
  usage?: { input_tokens?: number; output_tokens?: number; cost?: number };
}

/**
 * TypeSafe Gyro (`POST /v1/systemone`, or OpenRouter's Decisions route with an OpenRouter key): one request, all
 * questions answered in parallel. A text-only request sent the same way within 15 minutes gets the answers Gyro gave it
 * (`caches.gyroAnswers`, on in the server), and the judgments of a `group` go as one request.
 */
export function createGyroJudge(options: {
  /** Read on every call (`gyro-key.ts`): without one it throws `GyroOffError`. */
  key: GyroKeySource;
  gateway: Pick<ModelGateway, "recordExternalUsage">;
  baseURL?: string;
  model?: string;
  timeoutMs?: number;
  /** For images and `box` (`jev-preview` by default: images are a preview feature there). */
  visionModel?: string;
  /** Images make a request bigger and slower: its own timeout (default 6 s). */
  visionTimeoutMs?: number;
  fetch?: typeof fetch;
}): Judge {
  const timeoutFor = (request: JudgeRequest, vision: boolean) =>
    vision
      ? (options.visionTimeoutMs ?? Math.max(VISION_TIMEOUT_MS, options.timeoutMs ?? 0))
      : (request.timeoutMs ?? options.timeoutMs ?? TEXT_TIMEOUT_MS);

  const call = async (request: JudgeRequest, vision: boolean): Promise<Record<string, JudgeAnswer>> => {
    const model = vision ? (options.visionModel ?? VISION_MODEL) : (options.model ?? TEXT_MODEL);
    const assets: Record<string, { data_base64: string; format: string }> = {};
    for (const [key, image] of Object.entries(request.images ?? {})) {
      assets[key] = { data_base64: image.data, format: image.format };
    }
    const body = await callGyro<GyroBody>(options.key, {
      fetch: options.fetch,
      baseURL: options.baseURL,
      // Images and Box questions are off unless asked for on each request.
      headers: vision ? { "TypeSafe-Danger-Zone-Images": "true" } : undefined,
      body: {
        state: request.state,
        model,
        questions: request.questions,
        ...(Object.keys(assets).length > 0 ? { assets } : {}),
      },
      timeoutMs: timeoutFor(request, vision),
    }).catch((error: unknown) => {
      throw withJudgeCall(error, model, "typesafe");
    });
    const inputTokens = body.usage?.input_tokens ?? 0;
    const outputTokens = body.usage?.output_tokens ?? 0;
    request.onUsage?.({ inputTokens, outputTokens });
    await options.gateway
      .recordExternalUsage({
        orgId: request.orgId,
        agentId: request.agentId,
        runId: request.runId,
        kind: "router",
        provider: "typesafe",
        model: body.model ?? model,
        requestedModel: request.kind,
        inputTokens,
        outputTokens,
        costNanoUsd: gyroCostOf(body.usage),
      })
      .catch(() => {});
    const answers: Record<string, JudgeAnswer> = {};
    for (const [id, question] of Object.entries(request.questions))
      answers[id] = answerFor(question, body.answers?.[id]);
    return answers;
  };

  /** Same org, model, state and questions: the answers Gyro gave a moment ago. */
  const textCall = (request: JudgeRequest) => {
    const key = `${request.orgId}:${sha256(JSON.stringify([options.model ?? "", request.state, request.questions]))}`;
    return caches.gyroAnswers.getOrLoad(key, () => call(request, false)) as Promise<Record<string, JudgeAnswer>>;
  };

  return {
    name: "gyro",
    async ask(request) {
      refuseConfidential(request);
      if (judgeSeesImages(request)) return call(request, true);
      // Without a key it fails at once (`GyroOffError`): nothing waits on a group for that.
      const keyed = typeof options.key === "string" || options.key.usable();
      return request.group && keyed ? request.group.join(request, textCall) : textCall(request);
    },
  };
}
