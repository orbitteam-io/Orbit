import Anthropic from "@anthropic-ai/sdk";
import type { MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { mapStopReason, refusesThinking, toProviderError } from "./anthropic/errors";
import { type Compat, planCall, STRUCTURED_OUTPUT } from "./anthropic/request";
import { emptyPartial, startUsage, usageOf } from "./anthropic/usage";
import { fromContentBlock, toMessageParams, toSystem, toTools } from "./anthropic/wire";
import {
  type ContentBlock,
  laidOut,
  type ModelProvider,
  type ModelRequest,
  type ModelResult,
  ProviderError,
} from "./types";

/** What a progress block says in place of work a stop cut short; it is not a note of the model's. */
const INTERRUPTED_NOTE = "This part of the response was interrupted before it finished.";

type AnswerBlock = Extract<ContentBlock, { type: "tool_use" }>;

function isAnswer(block: ContentBlock): block is AnswerBlock {
  return block.type === "tool_use" && block.name === STRUCTURED_OUTPUT;
}

/**
 * The Messages API, streamed. Each call builds its own client with the organization's decrypted key, which is never
 * cached or logged.
 *
 * Caching. Tools are sent stable ones first, each group sorted by name so the prefix never shifts, with a breakpoint
 * after the last stable tool: loading another tool group keeps them cached. System blocks marked `cache` get
 * breakpoints (the latest ones, within the four allowed), and top-level automatic caching follows the conversation as
 * it grows in a tool loop. With `cacheTtl: "1h"` the tool and system breakpoints last an hour; the automatic one stays
 * at five minutes, since longer-lived entries have to come first.
 *
 * Tools and replay. Client tools stream their input eagerly; the Tool Gateway validates every input before anything
 * runs. Thinking and any other block the provider returns come back as `opaque` and are sent back byte for byte, and
 * only to the provider that wrote them.
 *
 * Thinking across calls. The API reads an earlier thinking block only while the system prompt, the tools and every
 * earlier message are exactly as they were when it was written, and otherwise refuses the call (for accounts created
 * since 2026-08-31). A run's tools can change between calls (a computer stops answering, a permission is granted), so
 * the API is told to drop such a block instead. That drops all later thinking too, so the reply is marked `restart` and
 * older thinking is never sent again. A call refused over its thinking anyway is sent once more with none, and that
 * reply is a `restart` as well. Both cases are reported on `ModelResult.thinking`.
 *
 * Also: `outputSchema` becomes `output_config.format`; models flagged `serverSideFallback` opt into the API's own
 * fallback on refusal, and the model that answered is reported for pricing; a stream that fails midway reports the
 * usage seen so far (`ProviderError.partial`); a refusal keeps the API's error type and words.
 *
 * `compat` aims the adapter at another company's Anthropic-compatible endpoint (`baseURL`, `id`). It keeps the beta
 * client and the system breakpoints, and drops what such endpoints do not all accept: top-level caching (they cache
 * prefixes on their own), fallbacks, eager input streaming, `countTokens` and `output_config.format`. Structured output
 * becomes a `structured_output` tool, forced where `tool_choice: any` is honored, whose input is returned as the reply's
 * JSON text. Medium effort is sent as high (Kimi and GLM accept only low, high and max). Pictures in tool results are
 * sent only where they will be read: all of them with `compat.images` (set by whoever knows the model, as the endpoint
 * adapter does for Claude behind a cloud), only pictures when the model's catalog row says `images`, otherwise none.
 */
export function createAnthropicProvider(
  options: {
    /** The provider's id in `PROVIDERS`. */
    id?: string;
    baseURL?: string;
    compat?: Compat;
    maxRetries?: number;
    /**
     * Ask models that hide their notes between tool calls for them (`thinking.display: "updates"`), passed to
     * `onNote`. On by default. Thinking stays hidden either way, and every block goes back unchanged.
     */
    progressNotes?: boolean;
    /** Tests only: a scripted transport. */
    fetch?: typeof fetch;
  } = {},
): ModelProvider {
  const id = options.id ?? "anthropic";
  const { compat } = options;
  /** A new client per call, holding the organization's decrypted key only for that call. */
  const clientFor = (apiKey: string, workspaceId?: string) =>
    new Anthropic({
      apiKey,
      baseURL: options.baseURL,
      maxRetries: options.maxRetries ?? 2,
      fetch: options.fetch,
      // A key not scoped to a workspace has to name one on every request.
      ...(workspaceId ? { defaultHeaders: { "anthropic-workspace-id": workspaceId } } : {}),
    });

  const provider: ModelProvider = {
    id,
    async stream(input, { apiKey, workspaceId, onDelta, onNote }): Promise<ModelResult> {
      const request = laidOut(input);
      const plan = planCall(request, id, compat, options.progressNotes !== false);
      const client = () => clientFor(apiKey, workspaceId);

      // A pre-warm (`maxTokens` 0) writes the prompt to the cache and answers nothing, so no output is billed.
      if (request.maxTokens === 0 && !compat) {
        try {
          const body = {
            ...plan.body(true),
            max_tokens: 0,
            stream: false,
          } as unknown as MessageCreateParamsNonStreaming;
          const message = await client().beta.messages.create(body, { signal: request.signal });
          return {
            text: "",
            content: [],
            model: message.model,
            stopReason: "max_tokens",
            usage: usageOf(message.usage),
          };
        } catch (error) {
          throw toProviderError(error);
        }
      }

      const partial = emptyPartial();
      const attempt = async (withThinking: boolean): Promise<ModelResult> => {
        const stream = client().beta.messages.stream(plan.body(withThinking), {
          signal: request.signal,
        });
        // A progress note arrives as one thinking block's deltas and is passed on whole when that block ends. Only
        // when asked for: a model that summarizes its reasoning anyway would otherwise be passed on instead.
        let note: string | null = null;
        stream.on("streamEvent", (event) => {
          switch (event.type) {
            case "content_block_start":
              note = plan.updates && event.content_block.type === "thinking" ? "" : null;
              break;
            case "content_block_delta":
              if (event.delta.type === "thinking_delta" && note !== null) note += event.delta.thinking;
              else if (event.delta.type === "input_json_delta") partial.outputChars += event.delta.partial_json.length;
              break;
            case "content_block_stop":
              if (note !== null) {
                const said = note.trim();
                note = null;
                if (said && said !== INTERRUPTED_NOTE) onNote?.(said);
              }
              break;
            case "message_start":
              startUsage(partial, event.message.usage);
              break;
            case "message_delta":
              partial.outputTokens = event.usage.output_tokens;
              break;
          }
        });
        stream.on("text", (delta) => {
          partial.outputChars += delta.length;
          onDelta(delta);
        });
        const message = await stream.finalMessage();

        const dropped: Record<string, number> = {};
        for (const change of message.input_transformations ?? []) {
          if (change.type === "thinking_dropped") dropped[change.reason] = (dropped[change.reason] ?? 0) + 1;
        }
        const blocks = message.content.map((block) => fromContentBlock(block, id));
        const answer = plan.answerSchema ? blocks.find(isAnswer) : undefined;
        // Shaped as `output_config.format` would give it: the JSON as the only text, after any thinking.
        const content: ContentBlock[] = answer
          ? [...blocks.filter((block) => block.type === "opaque"), { type: "text", text: JSON.stringify(answer.input) }]
          : blocks;
        // Only a prefix mismatch takes the later thinking with it; a block another model wrote (a fallback) goes alone.
        const head = content[0];
        if (head && (!withThinking || dropped.prefix_binding_mismatch)) head.restart = id;

        const result: ModelResult = {
          text: content.map((block) => (block.type === "text" ? block.text : "")).join(""),
          content,
          model: message.model,
          stopReason: answer ? "end_turn" : mapStopReason(message.stop_reason),
          usage: usageOf(message.usage),
        };
        if (Object.keys(dropped).length > 0) result.thinking = { dropped };
        if (plan.leftOut) result.imagesLeftOut = true;
        return result;
      };

      /** A failure, carrying the usage seen so far when the stream had started. */
      const failed = (error: unknown) => {
        const mapped = toProviderError(error);
        if (partial.inputTokens !== null || partial.outputChars > 0) mapped.partial = partial;
        return mapped;
      };

      let refusal: string;
      try {
        return await attempt(true);
      } catch (error) {
        if (!refusesThinking(error)) throw failed(error);
        refusal = toProviderError(error).message;
      }
      // Refused for its thinking: once more without any.
      try {
        return { ...(await attempt(false)), thinking: { refused: refusal } };
      } catch (error) {
        const last = failed(error);
        throw new ProviderError(
          `${refusal} (sent again without its thinking: ${last.message})`,
          last.retryable,
          last.status,
          last.partial,
          last.said,
        );
      }
    },
  };

  if (compat) return provider;
  return {
    ...provider,
    async countTokens(request: ModelRequest, { apiKey, workspaceId }: { apiKey: string; workspaceId?: string }) {
      const hasTools = request.tools !== undefined && request.tools.length > 0;
      try {
        const counted = await clientFor(apiKey, workspaceId).beta.messages.countTokens({
          model: request.model,
          system: toSystem(request),
          messages: toMessageParams(request.messages, id),
          ...(hasTools ? { tools: toTools(request.tools ?? [], true) } : {}),
        });
        return counted.input_tokens;
      } catch (error) {
        throw toProviderError(error);
      }
    },
  };
}
