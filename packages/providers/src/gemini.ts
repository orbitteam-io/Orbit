import { errorOf, type GoogleError, isBlocked } from "./gemini/errors";
import { geminiImages, INTERACTIONS_URL } from "./gemini/pictures";
import { type Built, blockOf, type Step, stepText, toBody, type Usage, usageOf } from "./gemini/wire";
import { sseData } from "./sse";
import {
  type ContentBlock,
  estimateTokens,
  laidOut,
  type ModelProvider,
  type ModelResult,
  type PartialUsage,
  ProviderError,
  promptChars,
  type StopReason,
} from "./types";

interface StreamEvent {
  event_type: string;
  index?: number;
  step?: Step;
  delta?: { type: string; text?: string; arguments?: string; signature?: string; content?: unknown };
  /** On `step.stop`: the running total since the interaction began. */
  usage?: Usage;
  interaction?: { model?: string; status?: string; usage?: Usage; errors?: GoogleError[] };
  error?: GoogleError;
}

function stopReasonOf(blocked: boolean, content: ContentBlock[], status: string | undefined): StopReason {
  if (blocked) return "refusal";
  if (content.some((block) => block.type === "tool_use")) return "tool_use";
  if (status === "incomplete") return "max_tokens";
  if (status === "completed") return "end_turn";
  return "other";
}

/**
 * Gemini through Google's Interactions API (`POST /v1beta/interactions`), streamed over plain `fetch`.
 *
 * Nothing is stored (`store: false`), so nothing lands in the key owner's AI Studio logs, and every call sends the
 * whole history as steps. Thought steps come back as `opaque` blocks and are replayed exactly, which Google requires to
 * keep the reasoning going; other providers' blocks are dropped.
 *
 * `effort` maps to `thinking_level` (`none` is the lowest the model allows); thought summaries are off; output is capped
 * at the 65,536 tokens a call may request; `outputSchema` maps to `response_format`.
 *
 * Usage comes from the finished interaction, else from the last step's running total, else it is estimated, so a call
 * is never recorded as free. A blocked reply is a refusal. A failure midway reports what had arrived
 * (`ProviderError.partial`); a call stopped after Google created the interaction reports usage even before any words,
 * with the prompt estimated.
 */
export function createGeminiProvider(
  options: { /** Tests only: a scripted transport. */ fetch?: typeof fetch } = {},
): ModelProvider {
  const http = options.fetch ?? fetch;
  return {
    id: "gemini",
    async stream(input, { apiKey, onDelta }): Promise<ModelResult> {
      const request = laidOut(input);
      const partial: PartialUsage = {
        inputTokens: null,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: null,
        outputChars: 0,
      };
      const built: Built[] = [];
      let model = request.model;
      let status: string | undefined;
      let usage: Usage | undefined;
      let blocked = false;
      let created = false;
      const received = (text: string) => {
        partial.outputChars += text.length;
      };
      const said = (text: string) => {
        received(text);
        onDelta(text);
      };

      const onInteraction = (event: StreamEvent) => {
        created = true;
        model = event.interaction?.model ?? model;
        if (event.event_type !== "interaction.completed") return;
        status = event.interaction?.status;
        usage = event.interaction?.usage ?? usage;
        if (status !== "failed" && status !== "cancelled") return;
        const first = event.interaction?.errors?.[0];
        if (isBlocked(first?.code)) blocked = true;
        else throw errorOf(undefined, first?.code ?? "api_error", first?.message);
      };

      const onDeltaEvent = (step: Built, delta: NonNullable<StreamEvent["delta"]>) => {
        switch (delta.type) {
          case "text":
            if (!delta.text) return;
            step.text += delta.text;
            said(delta.text);
            return;
          case "arguments_delta":
            if (!delta.arguments) return;
            step.args += delta.arguments;
            received(delta.arguments);
            return;
          case "thought_signature":
            if (!delta.signature) return;
            step.step.signature = delta.signature;
            received(delta.signature);
            return;
          case "thought_summary":
            if (!delta.content) return;
            step.step.summary = [...((step.step.summary as unknown[] | undefined) ?? []), delta.content];
            received(JSON.stringify(delta.content));
            return;
        }
      };

      try {
        let res: Response;
        try {
          res = await http(INTERACTIONS_URL, {
            method: "POST",
            headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
            body: JSON.stringify(toBody(request)),
            signal: request.signal,
          });
        } catch {
          throw new ProviderError("could not reach provider", true);
        }
        if (!res.ok || !res.body) {
          const failure = (await res.json().catch(() => null)) as { error?: GoogleError } | null;
          throw errorOf(res.status, failure?.error?.code, failure?.error?.message);
        }

        for await (const data of sseData(res.body)) {
          if (data === "[DONE]") break;
          const event = JSON.parse(data) as StreamEvent;
          const kind = event.event_type;
          if (kind === "interaction.created" || kind === "interaction.completed") {
            onInteraction(event);
          } else if (kind === "step.start") {
            if (!event.step || event.index === undefined) continue;
            // A reply can begin with its first words already inside the step.
            const text = stepText(event.step.content);
            built[event.index] = { step: { ...event.step }, text, args: "" };
            if (text) said(text);
          } else if (kind === "step.delta") {
            const step = event.index === undefined ? undefined : built[event.index];
            if (step && event.delta) onDeltaEvent(step, event.delta);
          } else if (kind === "step.stop") {
            if (event.usage) usage = event.usage;
          } else if (kind === "error") {
            const code = event.error?.code ?? "api_error";
            if (!isBlocked(code)) throw errorOf(undefined, code, event.error?.message);
            blocked = true;
            break;
          }
        }

        if (!blocked && !status)
          throw new ProviderError("could not read the model's reply: the stream ended early", true);
        const content: ContentBlock[] = [];
        for (const step of built) {
          if (!step) continue;
          const block = blockOf(step);
          if (block.type !== "text" || block.text) content.push(block);
        }
        return {
          text: content.map((block) => (block.type === "text" ? block.text : "")).join(""),
          content,
          model,
          stopReason: stopReasonOf(blocked, content, status),
          usage: usage
            ? usageOf(usage)
            : {
                inputTokens: estimateTokens(promptChars(request)),
                outputTokens: estimateTokens(partial.outputChars),
                cacheReadTokens: 0,
                cacheWriteTokens: 0,
              },
        };
      } catch (error) {
        let mapped: ProviderError;
        if (request.signal?.aborted) mapped = new ProviderError("request aborted", false);
        else if (error instanceof ProviderError) mapped = error;
        else {
          const why = error instanceof Error ? error.message : String(error);
          mapped = new ProviderError(`could not read the model's reply: ${why}`, true);
        }
        // Google bills nothing for a call that fails with a 400 or a 500, but a stopped call may have been thinking a
        // while: thinking comes before any words, and its signature only when the thought ends.
        if (partial.outputChars > 0 || usage || (created && request.signal?.aborted)) {
          mapped.partial = { ...partial, ...(usage ? usageOf(usage) : {}) };
        }
        throw mapped;
      }
    },
    generateImage: (request, { apiKey }) => geminiImages(http, request, apiKey),
  };
}
