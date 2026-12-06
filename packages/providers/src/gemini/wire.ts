/** Orbit's requests as Interactions API steps, and the streamed steps back as Orbit's blocks. */
import { effortWithin, MODEL_CATALOG } from "../catalog";
import {
  type ContentBlock,
  type ModelMessage,
  type ModelRequest,
  type ModelUsage,
  PDF_MEDIA_TYPE,
  ProviderError,
  stableToolsFirst,
  systemText,
} from "../types";

/** The largest `max_output_tokens` a foreground call may ask for; above it Google answers 400. */
const OUTPUT_CEILING = 65_536;

/** One step of an interaction (`user_input`, `model_output`, `thought`, `function_call`, `function_result`, …). */
export type Step = Record<string, unknown> & { type: string };

/** Running totals Google reports for an interaction. */
export interface Usage {
  total_input_tokens?: number;
  total_cached_tokens?: number;
  total_output_tokens?: number;
  total_thought_tokens?: number;
  total_tool_use_tokens?: number;
}

/** A step being assembled from the stream: the step itself (what gets replayed), its text, and its arguments. */
export interface Built {
  step: Step;
  text: string;
  args: string;
}

/**
 * The history as steps. Consecutive texts of one turn share a step; tool calls and results are steps of their own.
 * Gemini's own opaque blocks are replayed as they came; another provider's (Claude's thinking, OpenAI's reasoning)
 * cannot be, and are dropped.
 */
export function toInput(messages: ModelMessage[]): Step[] {
  const steps: Step[] = [];
  const toolNames = new Map<string, string>();
  for (const message of messages) {
    const blocks: ContentBlock[] =
      typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
    let openTexts: { type: "text"; text: string }[] | null = null;
    for (const block of blocks) {
      if (block.type === "text") {
        if (!block.text) continue;
        if (openTexts === null) {
          openTexts = [];
          steps.push({ type: message.role === "user" ? "user_input" : "model_output", content: openTexts });
        }
        openTexts.push({ type: "text", text: block.text });
        continue;
      }
      if (block.type === "tool_use") {
        toolNames.set(block.id, block.name);
        steps.push({ type: "function_call", id: block.id, name: block.name, arguments: block.input });
      } else if (block.type === "tool_result") {
        const name = toolNames.get(block.toolUseId);
        const attachments = (block.images ?? []).map((image) => ({
          type: image.mediaType === PDF_MEDIA_TYPE ? "document" : "image",
          data: image.data,
          mime_type: image.mediaType,
        }));
        const step: Step = { type: "function_result", call_id: block.toolUseId };
        if (name) step.name = name;
        step.result = [{ type: "text", text: block.content }, ...attachments];
        if (block.isError) step.is_error = true;
        steps.push(step);
      } else if (block.provider === "gemini") {
        steps.push(block.data as Step);
      } else {
        continue;
      }
      openTexts = null;
    }
  }
  return steps;
}

/** The streaming request body. Stateless (`store: false`): the whole history goes every time. */
export function toBody(request: ModelRequest) {
  const lowest = MODEL_CATALOG[request.model]?.leastThinking === "minimal" ? "minimal" : "low";
  const level = request.effort === "none" ? lowest : effortWithin(request.effort);
  const system = systemText(request.system);
  const tools = request.tools ?? [];
  const generation: Record<string, unknown> = {
    max_output_tokens: Math.min(request.maxTokens, OUTPUT_CEILING),
    thinking_summaries: "none",
  };
  if (level) generation.thinking_level = level;
  return {
    model: request.model,
    // Gemini caches prompt prefixes on its own, so the system blocks need no breakpoints.
    ...(system ? { system_instruction: system } : {}),
    input: toInput(request.messages),
    ...(tools.length > 0
      ? {
          tools: stableToolsFirst(tools).map((tool) => ({
            type: "function",
            name: tool.name,
            description: tool.description,
            parameters: tool.inputSchema,
          })),
        }
      : {}),
    generation_config: generation,
    ...(request.outputSchema
      ? { response_format: { type: "text", mime_type: "application/json", schema: request.outputSchema } }
      : {}),
    stream: true,
    store: false,
  };
}

/** The joined text items of a step's content. */
export function stepText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  let text = "";
  for (const item of content) {
    if (item && typeof item === "object" && item.type === "text") text += String(item.text ?? "");
  }
  return text;
}

/** A finished step as an Orbit block. */
export function blockOf({ step, text, args }: Built): ContentBlock {
  if (step.type === "model_output") return { type: "text", text };
  if (step.type !== "function_call") return { type: "opaque", provider: "gemini", data: step };
  let input = step.arguments as Record<string, unknown> | undefined;
  if (args) {
    try {
      input = JSON.parse(args) as Record<string, unknown>;
    } catch (error) {
      throw new ProviderError(`could not read the model's reply: ${(error as Error).message}`, true);
    }
  }
  return { type: "tool_use", id: String(step.id), name: String(step.name), input: input ?? {} };
}

/**
 * Google's totals as Orbit's usage: input without its cached part (plus tool-use tokens), cached input as cache reads,
 * thinking counted as output (it is billed at that rate), and no cache writes since Gemini caches implicitly.
 */
export function usageOf(usage: Usage): ModelUsage {
  const cached = usage.total_cached_tokens ?? 0;
  return {
    inputTokens: Math.max(0, (usage.total_input_tokens ?? 0) - cached) + (usage.total_tool_use_tokens ?? 0),
    outputTokens: (usage.total_output_tokens ?? 0) + (usage.total_thought_tokens ?? 0),
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
  };
}
