import OpenAI from "openai";
import { createAnthropicProvider } from "./anthropic";
import { parseCustomModel } from "./catalog";
import { endpointModelList, endpointOutputLimit } from "./custom/models";
import { boundedFetch, endpointHeaders, withHeaders } from "./custom/transport";
import { openAIImages } from "./openai";
import { createOpenRouterProvider } from "./openrouter";
import { type Endpoint, type ModelProvider, type ModelResult, ProviderError } from "./types";

export { endpointOutputLimit, listEndpointModels, parseEndpointModels } from "./custom/models";
export {
  boundedFetch,
  ENDPOINT_CALL_TIMEOUT_MS,
  ENDPOINT_REPLY_MAX_BYTES,
  endpointHeaders,
  withHeaders,
} from "./custom/transport";

/** The APIs a workspace's own endpoint may speak (a gateway, Ollama, vLLM, LM Studio, LiteLLM…). */
export type EndpointStyle = Endpoint["style"];
export const ENDPOINT_STYLES = ["openai", "anthropic"] as const satisfies readonly EndpointStyle[];

/**
 * The families whose models read pictures in tool results on any Anthropic-compatible endpoint, by a word in every
 * one of their ids however it is served (a cloud's runtime prefixes it: `global.anthropic.claude-sonnet-5-5`). Any
 * other model there gets its tool results as text only: nothing says it takes pictures.
 */
const READS_TOOL_PICTURES: readonly RegExp[] = [/claude/i];

/** A picture an endpoint answered with by address, read through the same bounded fetch. */
function pictureReader(http: typeof fetch, signal: AbortSignal | undefined) {
  return async (url: string): Promise<Uint8Array> => {
    let answer: Response;
    try {
      if (!/^https?:\/\//i.test(url)) throw new Error("not a web address");
      answer = await http(url, { signal });
    } catch {
      throw new ProviderError("could not read the endpoint's picture", true);
    }
    if (!answer.ok) {
      throw new ProviderError(`the endpoint answered ${answer.status} for its picture`, true, answer.status);
    }
    return new Uint8Array(await answer.arrayBuffer());
  };
}

/**
 * The one adapter for every workspace endpoint (ADR 0146), registered as `custom`. Each call names its endpoint
 * (`StreamOptions.endpoint`) and goes through a catalog adapter pointed at it: Anthropic's in its compatible mode, or
 * the Chat Completions one OpenRouter uses. The endpoint's own model id is sent and the full `custom:` id comes back,
 * so a catalog id it may share is never priced at the catalog's prices; a cost the server reports is dropped, since the
 * admin's prices count. `version` is this server's, for an endpoint that wants it in the User-Agent
 * (`endpointHeaders`).
 */
export function createCustomProvider(
  options: { fetch?: typeof fetch; maxRetries?: number; version?: string } = {},
): ModelProvider {
  const bounded = boundedFetch(options.fetch);

  const adapterFor = (endpoint: Endpoint, model: string, http: typeof fetch) => {
    if (endpoint.style === "anthropic") {
      const images = READS_TOOL_PICTURES.some((family) => family.test(model));
      return createAnthropicProvider({
        id: "custom",
        baseURL: endpoint.baseURL,
        compat: { toolChoiceAny: false, images },
        fetch: http,
        maxRetries: options.maxRetries,
      });
    }
    return createOpenRouterProvider({
      compatible: { id: "custom", baseURL: endpoint.baseURL },
      fetch: http,
      maxRetries: options.maxRetries,
    });
  };

  return {
    id: "custom",
    async stream(request, streamOptions): Promise<ModelResult> {
      const endpoint = streamOptions.endpoint;
      const parsed = parseCustomModel(request.model);
      if (!endpoint || !parsed) throw new ProviderError("this model has no endpoint", false);
      const session = streamOptions.session ?? crypto.randomUUID();
      const extra = endpointHeaders(endpoint.baseURL, session, options.version);
      const http = extra ? withHeaders(bounded, extra) : bounded;
      const answer = await adapterFor(endpoint, parsed.model, http).stream(
        { ...request, model: parsed.model },
        streamOptions,
      );
      const { costNanoUsd: _reported, ...result } = answer;
      return { ...result, model: request.model };
    },
    async outputLimit(model, { apiKey, endpoint }) {
      const parsed = parseCustomModel(model);
      if (!endpoint || !parsed) return null;
      const list = await endpointModelList(endpoint, apiKey, bounded);
      return endpointOutputLimit(list, parsed.model);
    },
    /**
     * Pictures from an endpoint that speaks OpenAI's Images API (`/images/generations`, `/images/edits`, ADR 0197),
     * through the same bounded fetch. The workspace prices them (`imageCostNanoUsd`): a reported cost is dropped.
     */
    async generateImage(request, { apiKey, endpoint }) {
      if (endpoint?.style !== "openai") throw new ProviderError("this endpoint makes no pictures", false);
      const model = parseCustomModel(request.model)?.model ?? request.model;
      const client = new OpenAI({
        apiKey,
        baseURL: endpoint.baseURL,
        fetch: bounded,
        maxRetries: options.maxRetries ?? 2,
      });
      const made = await openAIImages(
        client,
        { ...request, model },
        { compatible: true, fetchUrl: pictureReader(bounded, request.signal) },
      );
      const { costNanoUsd: _reported, ...result } = made;
      return result;
    },
  };
}
