/**
 * Everything decided about a call before it is made: which tools go, how much the model thinks, what is cached, and
 * the request body for a call with or without the thinking sent back.
 */
import type {
  BetaMessageStreamParams,
  BetaThinkingConfigParam,
  BetaTool,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { effortWithin, MODEL_CATALOG } from "../catalog";
import { hasToolImages, lostWithoutImages, type ModelRequest, withoutImages } from "../types";
import { cacheControl, systemBreakpoints } from "./cache";
import { toMessageParams, toSystem, toTools } from "./wire";

/** A compatible endpoint returns structured output through this tool: its input is the answer. */
export const STRUCTURED_OUTPUT = "structured_output";

/** Lets a request say what happens to thinking the API can no longer verify (`block_binding`). */
const THINKING_BINDING_BETA = "thinking-binding-controls-2026-08-01";
const THINKING_UPDATES_BETA = "thinking-display-updates-2026-08-18";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export interface Compat {
  toolChoiceAny: boolean;
  images?: boolean;
}

export interface CallPlan {
  /** A JSON schema the answer must follow on an endpoint without `output_config.format`, via the tool above. */
  answerSchema: unknown;
  /** Some pictures in tool results were left out because the endpoint would not read them. */
  leftOut: boolean;
  /** Thinking deltas are progress notes to pass on. */
  updates: boolean;
  /** The request body; `withThinking` false sends no thinking back. */
  body(withThinking: boolean): BetaMessageStreamParams;
}

function answerTool(schema: unknown): BetaTool {
  return {
    name: STRUCTURED_OUTPUT,
    description: "Answer by calling this tool once, with your whole answer as its input. Don't answer in text.",
    input_schema: schema as BetaTool["input_schema"],
  };
}

export function planCall(
  input: ModelRequest,
  provider: string,
  compat: Compat | undefined,
  progressNotes: boolean,
): CallPlan {
  const request = input;
  const info = MODEL_CATALOG[request.model];
  const own = compat === undefined;
  const fallback = own && info?.serverSideFallback === true;
  const format = own ? request.outputSchema : undefined;
  const answerSchema = own ? undefined : request.outputSchema;

  const tools = toTools(request.tools ?? [], own, own ? cacheControl(request) : undefined);
  if (answerSchema) tools.push(answerTool(answerSchema));
  const forced = Boolean(answerSchema && compat?.toolChoiceAny);

  // Effort `none` turns thinking off where the model allows that and means `low` elsewhere. A forced tool is refused
  // while the model thinks, so a forced answer goes without thinking (or unforced on a model that always thinks).
  // With thinking off a compatible endpoint is sent no effort at all: MiniMax takes one only on its always-thinking
  // model.
  const thinkingOff = (request.effort === "none" || forced) && info?.leastThinking === "off";
  let effort: ReturnType<typeof effortWithin> | "low" | "high" | undefined;
  if (!(thinkingOff && compat)) effort = request.effort === "none" ? "low" : effortWithin(request.effort, info);
  // Kimi and GLM accept only low, high and max.
  if (compat && effort === "medium") effort = "high";

  const textOnly = Boolean(compat && !compat.images);
  const pictures = textOnly && info?.images === true;
  const leftOut = textOnly && hasToolImages(request.messages, lostWithoutImages(pictures));
  const updates = own && !thinkingOff && progressNotes && info?.thinkingUpdates === true;
  const messages = textOnly ? withoutImages(request.messages, request.model, pictures) : request.messages;

  const body = (withThinking: boolean): BetaMessageStreamParams => {
    // `block_binding` is accepted only with thinking on; the call made without thinking goes plain.
    const bind = withThinking && own && !thinkingOff;
    const betas: string[] = [];
    if (fallback) betas.push(FALLBACK_BETA);
    if (bind) betas.push(THINKING_BINDING_BETA);
    if (updates) betas.push(THINKING_UPDATES_BETA);

    const out: BetaMessageStreamParams = {
      model: request.model,
      max_tokens: request.maxTokens,
      system: toSystem(request, own ? systemBreakpoints(request) : undefined),
      // Behind a compatible endpoint, Anthropic refuses a one-hour breakpoint after the system's five-minute ones.
      messages: toMessageParams(messages, provider, withThinking, own ? cacheControl(request) : undefined),
    };
    if (own) out.cache_control = { type: "ephemeral" };
    if (tools.length > 0) out.tools = tools;
    if (forced && thinkingOff) out.tool_choice = { type: "any" };
    if (thinkingOff) out.thinking = { type: "disabled" };
    else if (bind || updates) {
      out.thinking = {
        type: "adaptive",
        ...(updates ? { display: "updates" as const } : {}),
        ...(bind ? { block_binding: { prefix_mismatch_behavior: "drop_block" as const } } : {}),
      } as BetaThinkingConfigParam;
    }
    if (format || effort) {
      out.output_config = {
        ...(format ? { format: { type: "json_schema" as const, schema: format } } : {}),
        ...(effort ? { effort: effort as NonNullable<BetaMessageStreamParams["output_config"]>["effort"] } : {}),
      };
    }
    if (betas.length > 0) out.betas = betas;
    if (fallback) out.fallbacks = "default";
    return out;
  };

  return { answerSchema, leftOut, updates, body };
}
