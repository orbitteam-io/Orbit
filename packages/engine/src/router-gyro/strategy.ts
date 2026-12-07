import { callGyro, type GyroKeySource } from "../gyro-key";
import { type RouterStrategy, type RoutingInput, type RoutingResult, socialChoice, withAddressee } from "../router";
import { type GyroUsage, gyroCostOf } from "./price";
import { gyroQuestions, gyroState, NONE } from "./questions";

interface GyroAnswer {
  type: "noul" | "choice" | "score";
  noul?: number;
  choice?: string;
  probabilities?: Record<string, number>;
  confidence?: number;
}

interface GyroBody {
  model?: string;
  answers?: Record<string, GyroAnswer>;
  usage?: { input_tokens?: number; output_tokens?: number; cost?: number };
}

const DEFAULT_MODEL = "jev-latest";
const DEFAULT_TIMEOUT_MS = 2000;
/** How far the best-placed Choice moves an agent's score: only enough to break a near-tie toward its pick. */
const NUDGE = 0.1;
/** How sure the social Choice must be before the router reacts with its emoji instead of answering. */
const REACT_CONFIDENCE = 0.5;

/** A probability in [0, 1]; anything that isn't a finite number is 0. */
const unit = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

/** Each agent's score: its own Noul, nudged toward the best-placed Choice's pick when there are two agents or more. */
function agentScores(input: RoutingInput, answers: Record<string, GyroAnswer>) {
  const best = answers.best_agent?.probabilities ?? {};
  const even = 1 / (input.candidates.length + 1);
  return input.candidates.map((agent, index) => {
    const noul = unit(answers[`agent_${index}`]?.noul);
    const nudge = input.candidates.length >= 2 ? NUDGE * ((best[agent.handle] ?? 0) - even) : 0;
    return { agentId: agent.agentId, score: unit(noul + nudge) };
  });
}

/** Why it decided, in a few words for the trace: whom it speaks to and which agent is best placed. */
function reasonOf(spokenTo: string | null, spokenToScore: number, choice: string | undefined, confidence: unknown) {
  const parts: string[] = [];
  if (spokenTo) parts.push(`to @${spokenTo} (${spokenToScore.toFixed(2)})`);
  if (choice) {
    parts.push(
      choice === NONE
        ? "no agent should reply"
        : `best @${choice} (confidence ${((confidence as number | undefined) ?? 0).toFixed(2)})`,
    );
  }
  return parts.join("; ");
}

/**
 * TypeSafe Gyro (System One) as the router's first step (docs/adr/0013-router.md, ADR 0074): one request to `POST
 * https://api.typesafe.ai/v1/systemone` with the conversation as `state` and the questions of `gyroQuestions` asked
 * together. It only scores, and `selectAgents` keeps the policy. It needs the installation's Gyro key (ADR 0073);
 * when it fails or takes too long, the chain's next step decides.
 */
export function createGyroRouterStrategy(options: {
  /** Read on each call (`gyro-key.ts`); with none it throws `GyroOffError`. */
  key: GyroKeySource;
  /** Records the call's usage (kind `router`, provider `typesafe`). */
  recordUsage(usage: GyroUsage): Promise<void>;
  baseURL?: string;
  model?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}): RouterStrategy {
  return {
    name: "gyro",
    on: () => typeof options.key === "string" || options.key.usable(),
    async decide(input: RoutingInput): Promise<RoutingResult> {
      const body = await callGyro<GyroBody>(options.key, {
        fetch: options.fetch,
        baseURL: options.baseURL,
        body: { state: gyroState(input), model: options.model ?? DEFAULT_MODEL, questions: gyroQuestions(input) },
        timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      });
      await options
        .recordUsage({
          orgId: input.orgId,
          model: body.model ?? options.model ?? DEFAULT_MODEL,
          inputTokens: body.usage?.input_tokens ?? 0,
          outputTokens: body.usage?.output_tokens ?? 0,
          costNanoUsd: gyroCostOf(body.usage),
        })
        .catch(() => {});

      const answers = body.answers ?? {};
      const spokenToOdds = answers.addressee?.probabilities ?? {};
      const scored = withAddressee(
        {
          agents: agentScores(input, answers),
          needsAgent: unit(answers.needs_agent?.noul),
          ...(answers.for_everyone ? { forEveryone: unit(answers.for_everyone.noul) } : {}),
        },
        new Map(input.candidates.map((agent) => [agent.agentId, unit(spokenToOdds[agent.handle])])),
      );
      const choice = answers.best_agent?.choice;
      const bestPlaced = input.candidates.find((agent) => agent.handle === choice);
      const spokenTo = input.candidates.find((agent) => agent.agentId === scored.addressee);
      const reason = reasonOf(
        spokenTo?.handle ?? null,
        spokenTo ? unit(spokenToOdds[spokenTo.handle]) : 0,
        choice,
        answers.best_agent?.confidence,
      );
      const social = answers.social?.choice;
      const emoji = social ? socialChoice(social) : null;
      return {
        ...scored,
        ...(bestPlaced
          ? { best: { agentId: bestPlaced.agentId, confidence: unit(answers.best_agent?.confidence) } }
          : {}),
        ...(answers.already_answered ? { alreadyAnswered: unit(answers.already_answered.noul) } : {}),
        ...(social
          ? {
              social: {
                react: emoji !== null && unit(answers.social?.confidence) >= REACT_CONFIDENCE,
                emoji: emoji ?? "",
              },
            }
          : {}),
        ...(reason ? { reason } : {}),
        strategy: "gyro",
        decidedBy: { step: "gyro" },
      };
    },
  };
}
