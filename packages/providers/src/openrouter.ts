import OpenAI from "openai";
import type { ChatCompletionCreateParamsStreaming } from "openai/resources/chat/completions";
import { isCustomModel, modelInfo } from "./catalog";
import type { ImageRequest } from "./images";
import { ATTRIBUTION, OPENROUTER_API } from "./openrouter/address";
import { routerError } from "./openrouter/errors";
import { openRouterImages } from "./openrouter/pictures";
import { type ChatChunk, ChatReply, costOf, usageOf } from "./openrouter/reply";
import { chatBody, effortRefusal, nearestEffort } from "./openrouter/request";
import {
  estimateTokens,
  hasToolImages,
  laidOut,
  lostWithoutImages,
  type ModelProvider,
  type ModelRequest,
  type ModelResult,
  type PartialUsage,
  ProviderError,
  promptChars,
} from "./types";

export { OPENROUTER_API } from "./openrouter/address";
export { checkOpenRouterKey } from "./openrouter/key";
export {
  enableOpenRouterModels,
  ensureOpenRouterModels,
  openRouterListed,
  setOpenRouterModels,
} from "./openrouter/list";
export { OPENROUTER_PICKS, parseOpenRouterModels } from "./openrouter/models";
export { reasoningFor } from "./openrouter/request";

/** An OpenRouter model id (`z-ai/glm-5.3`, `~z-ai/glm-latest`): among the catalog's, only Command Code's have a slash. */
export const isOpenRouterModel = (model: string) =>
  model.includes("/") && !isCustomModel(model) && !model.startsWith("commandcode:");

/**
 * Who serves a model: a workspace endpoint by its id, else the catalog or the list, else OpenRouter by the id's shape
 * (when its list hasn't been read yet).
 */
export function modelProvider(model: string) {
  if (isCustomModel(model)) return "custom";
  return modelInfo(model)?.provider ?? (isOpenRouterModel(model) ? "openrouter" : undefined);
}

/**
 * What each workspace endpoint said it takes for effort, per `${baseURL}|${model}`. Learned from its first refusal,
 * so only that one turn pays for it.
 */
const effortsTaken = new Map<string, readonly string[]>();

type Options = {
  maxRetries?: number;
  /** Outbound HTTP (tests: a scripted transport; a workspace endpoint: the guarded one). */
  fetch?: typeof fetch;
  /**
   * Another server's Chat Completions (a workspace's own endpoint, ADR 0146): sent to `baseURL` with no OpenRouter
   * attribution, routing, reasoning or cache markers, usage asked for, and its reported cost ignored.
   */
  compatible?: { id: string; baseURL: string };
};

/*
 * OpenRouter over Chat Completions, streamed through the OpenAI SDK (`./openrouter/*`).
 *
 * The system blocks go as one system message, tool calls and results as `tool_calls` and `tool` messages, and the
 * tools (cache-stable ones first) on every call. Claude's ids get cache breakpoints (an hour with `cacheTtl`) and
 * automatic caching; the other models cache a prompt's prefix on their own. The run's effort becomes `reasoning` at the
 * nearest effort the model takes, and its `reasoning_details` come back as one `opaque` block, sent back unchanged.
 * A JSON Schema answer goes as `response_format`, only to upstreams that honor it. Usage is split by cache rate and
 * `costNanoUsd` is what OpenRouter says it charged; with no usage chunk the tokens are estimated. A failure keeps what
 * arrived in `ProviderError.partial`.
 */
export function createOpenRouterProvider(options: Options = {}): ModelProvider {
  const compatible = options.compatible;
  const learnedAt = (request: ModelRequest) => (compatible ? `${compatible.baseURL}|${request.model}` : undefined);

  return {
    id: compatible?.id ?? "openrouter",
    async stream(input, { apiKey, onDelta }): Promise<ModelResult> {
      const request = laidOut(input);
      const received: PartialUsage = {
        inputTokens: null,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: null,
        outputChars: 0,
      };
      const reply = new ChatReply(request.model, onDelta);
      const keepCount = () => {
        received.outputChars = reply.chars;
      };
      try {
        const client = new OpenAI({
          apiKey,
          baseURL: compatible?.baseURL ?? OPENROUTER_API,
          ...(compatible ? {} : { defaultHeaders: ATTRIBUTION }),
          maxRetries: options.maxRetries ?? 2,
          fetch: options.fetch,
        });
        const body = chatBody(request, compatible !== undefined);
        const key = learnedAt(request);
        // An effort this endpoint refused before goes out already moved to one it takes.
        const taken = key ? effortsTaken.get(key) : undefined;
        if (taken && typeof body.reasoning_effort === "string") {
          const near = nearestEffort(body.reasoning_effort, taken);
          if (near) body.reasoning_effort = near;
        }
        const open = () =>
          client.chat.completions.create(body as unknown as ChatCompletionCreateParamsStreaming, {
            signal: request.signal,
          });
        let stream: Awaited<ReturnType<typeof open>>;
        try {
          stream = await open();
        } catch (error) {
          // A 400 comes before any stream, so nothing was said yet: the nearest effort it takes is worth one retry.
          const refused = key ? effortRefusal(error) : undefined;
          const near = refused && nearestEffort(refused.wanted, refused.supported);
          if (!key || !refused || !near) throw error;
          effortsTaken.set(key, refused.supported);
          body.reasoning_effort = near;
          stream = await open();
        }
        for await (const chunk of stream) {
          reply.take(chunk as unknown as ChatChunk);
          keepCount();
        }
        if (!reply.finish) throw new ProviderError("could not read the model's reply: the stream ended early", true);
        const content = reply.content();
        const usage = reply.usage;
        const cost = usage && !compatible ? costOf(usage) : undefined;
        const estimated = {
          inputTokens: estimateTokens(promptChars(request)),
          outputTokens: estimateTokens(reply.chars),
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        };
        return {
          text: reply.text,
          content,
          model: reply.model,
          stopReason: reply.stopReason(content),
          usage: usage ? usageOf(usage) : estimated,
          ...(cost !== undefined ? { costNanoUsd: cost } : {}),
          ...(hasToolImages(request.messages, lostWithoutImages()) ? { imagesLeftOut: true as const } : {}),
        };
      } catch (error) {
        keepCount();
        let failure: ProviderError;
        if (request.signal?.aborted) failure = new ProviderError("request aborted", false);
        else if (error instanceof ProviderError) failure = error;
        else failure = routerError(error, compatible !== undefined);
        const usage = reply.usage;
        if (received.outputChars > 0 || usage) failure.partial = { ...received, ...(usage ? usageOf(usage) : {}) };
        throw failure;
      }
    },
    // A workspace's own endpoint makes pictures through the Images API (`custom.ts`), never this route.
    ...(compatible
      ? {}
      : {
          generateImage: (request: ImageRequest, { apiKey }: { apiKey: string }) =>
            openRouterImages(options.fetch ?? fetch, request, apiKey),
        }),
  };
}
