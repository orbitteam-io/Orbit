import OpenAI from "openai";
import type { ResponseCreateAndStreamParams } from "openai/lib/responses/ResponseStream";
import type { Response, ResponseStreamEvent } from "openai/resources/responses/responses";
import { effortWithin, MODEL_CATALOG } from "./catalog";
import { openAIError, refusesSummary } from "./openai/errors";
import { openAIImages } from "./openai/pictures";
import { inputItems, resultOf, toolsFor } from "./openai/wire";
import { laidOut, type ModelProvider, type ModelRequest, type PartialUsage, systemText } from "./types";

export { openAIError, saidIn } from "./openai/errors";
export { openAIImages } from "./openai/pictures";

/*
 * OpenAI through the Responses API, streamed, with a fresh client for every call on the workspace's key (and its
 * organization and project headers when set).
 *
 * The request is stateless (`store: false`) and asks for `reasoning.encrypted_content`, so a reasoning model's
 * reasoning comes back as `opaque` blocks that a tool loop sends back unchanged (`./openai/wire.ts`). A JSON Schema
 * answer is `text.format` with `strict`; the run's effort becomes `reasoning.effort` on a reasoning model. Reasoning
 * summaries, on by default, go to `onNote`; an organization OpenAI refuses them to gets the same call again without.
 * A failure after text arrived keeps what was received in `ProviderError.partial`, so it can still be billed.
 */

type Options = {
  baseURL?: string;
  maxRetries?: number;
  /** Ask reasoning models for their reasoning summaries (`reasoning.summary: "auto"`), sent to `onNote`. Default on. */
  progressNotes?: boolean;
  /** Tests only: scripted transport. */
  fetch?: typeof fetch;
};

/**
 * The effort a reasoning model is asked for. `none` stays only on a model that can turn its reasoning off; any other
 * reasoning model gets `low` instead.
 */
function effortFor(request: ModelRequest) {
  const offAllowed = MODEL_CATALOG[request.model]?.leastThinking === "off";
  if (request.effort === "none" && !offAllowed) return "low";
  return effortWithin(request.effort);
}

/** The Responses API body for this request, with or without the reasoning summaries. */
function bodyOf(request: ModelRequest, summaries: boolean): ResponseCreateAndStreamParams {
  const effort = effortFor(request);
  const reasons = Boolean(MODEL_CATALOG[request.model]?.reasoning && effort);
  const body: ResponseCreateAndStreamParams = {
    model: request.model,
    instructions: systemText(request.system),
    input: inputItems(request.messages),
    max_output_tokens: request.maxTokens,
    store: false,
    include: ["reasoning.encrypted_content"],
  };
  if (request.tools?.length) body.tools = toolsFor(request);
  if (request.outputSchema) {
    body.text = { format: { type: "json_schema", name: "output", schema: request.outputSchema, strict: true } };
  }
  if (reasons && effort) body.reasoning = summaries ? { effort, summary: "auto" } : { effort };
  return body;
}

/** Summaries are worth asking for only from a model that reasons at all this turn. */
function wantsSummaries(request: ModelRequest, options: Options) {
  if (options.progressNotes === false) return false;
  const effort = effortFor(request);
  return Boolean(MODEL_CATALOG[request.model]?.reasoning && effort) && effort !== "none";
}

export function createOpenAIProvider(options: Options = {}): ModelProvider {
  const clientFor = (apiKey: string, organization?: string, project?: string) =>
    new OpenAI({
      apiKey,
      baseURL: options.baseURL,
      maxRetries: options.maxRetries ?? 2,
      fetch: options.fetch,
      organization: organization ?? null,
      project: project ?? null,
    });

  return {
    id: "openai",
    async stream(input, { apiKey, organization, project, onDelta, onNote }) {
      const request = laidOut(input);
      const received: PartialUsage = {
        inputTokens: null,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: null,
        outputChars: 0,
      };

      const listen = (event: ResponseStreamEvent) => {
        switch (event.type) {
          case "response.output_text.delta":
            received.outputChars += event.delta.length;
            onDelta(event.delta);
            break;
          case "response.function_call_arguments.delta":
            received.outputChars += event.delta.length;
            break;
          case "response.reasoning_summary_text.done": {
            const note = event.text.trim();
            if (note) onNote?.(note);
            break;
          }
        }
      };

      const attempt = async (summaries: boolean) => {
        const client = clientFor(apiKey, organization, project);
        const stream = client.responses.stream(bodyOf(request, summaries), { signal: request.signal });
        stream.on("event", listen);
        const response = await stream.finalResponse();
        // A failed response still ends its stream cleanly; taken as a reply it would be an empty one that "worked".
        if (response.status === "failed") {
          const failure = response.error ?? undefined;
          throw new OpenAI.APIError(undefined, failure, failure?.message, undefined);
        }
        return resultOf(response as unknown as Response);
      };

      const summaries = wantsSummaries(request, options);
      try {
        try {
          return await attempt(summaries);
        } catch (error) {
          const retryWithout = summaries && refusesSummary(error) && received.outputChars === 0;
          if (!retryWithout) throw error;
          return await attempt(false);
        }
      } catch (error) {
        const failure = openAIError(error);
        if (received.outputChars > 0) failure.partial = received;
        throw failure;
      }
    },
    generateImage: (request, { apiKey, organization, project }) =>
      openAIImages(clientFor(apiKey, organization, project), request),
  };
}
