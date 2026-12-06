/** Translation between Orbit's model messages and the Messages API's blocks, in both directions. */
import type {
  BetaContentBlock,
  BetaContentBlockParam,
  BetaMessageParam,
  BetaTextBlockParam,
  BetaTool,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import {
  type ContentBlock,
  type ModelMessage,
  type ModelRequest,
  PDF_MEDIA_TYPE,
  stableToolsFirst,
  type ToolImage,
  type ToolSpec,
} from "../types";
import type { CacheControl } from "./cache";

const FIVE_MINUTES: CacheControl = { type: "ephemeral" };

/**
 * The system prompt as text blocks. Each block marked `cache` gets a breakpoint, keeping only the latest `max` of them
 * so the request stays within the limit. Without `breakpoints` (another company's endpoint) every marked block keeps a
 * plain five-minute one. Empty blocks are dropped.
 */
export function toSystem(
  request: ModelRequest,
  breakpoints?: { control: CacheControl; max: number },
): BetaTextBlockParam[] {
  const control = breakpoints?.control ?? FIVE_MINUTES;
  if (typeof request.system === "string") return [{ type: "text", text: request.system, cache_control: control }];
  const blocks = request.system.filter((block) => block.text.length > 0);
  let marked = blocks.filter((block) => block.cache);
  if (breakpoints) marked = marked.slice(Math.max(0, marked.length - breakpoints.max));
  const withBreakpoint = new Set(marked);
  return blocks.map((block) =>
    withBreakpoint.has(block)
      ? { type: "text" as const, text: block.text, cache_control: control }
      : { type: "text" as const, text: block.text },
  );
}

/**
 * Tools in a deterministic order: the stable ones first, then the rest, each group by name. With `control`, the last
 * stable tool carries a breakpoint, so loading another tool group keeps the stable prefix cached.
 */
export function toTools(tools: ToolSpec[], eager: boolean, control?: CacheControl): BetaTool[] {
  const ordered = stableToolsFirst(tools);
  let lastStable = -1;
  ordered.forEach((tool, i) => {
    if (tool.stable) lastStable = i;
  });
  return ordered.map((tool, i) => {
    const out: BetaTool = {
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema as BetaTool["input_schema"],
    };
    if (eager) out.eager_input_streaming = true;
    if (control && i === lastStable) out.cache_control = control;
    return out;
  });
}

function isThinkingData(data: Record<string, unknown>): boolean {
  return data.type === "thinking" || data.type === "redacted_thinking";
}

type ImageMedia = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

/** A picture or PDF attached to a tool result, as the API takes it. */
function attachment(image: ToolImage) {
  if (image.mediaType === PDF_MEDIA_TYPE) {
    const doc = {
      type: "document" as const,
      source: { type: "base64" as const, media_type: PDF_MEDIA_TYPE, data: image.data },
    };
    return image.name ? { ...doc, title: image.name } : doc;
  }
  return {
    type: "image" as const,
    source: { type: "base64" as const, media_type: image.mediaType as ImageMedia, data: image.data },
  };
}

function toBlockParams(
  block: ContentBlock,
  provider: string,
  keepThinking: boolean,
  control: CacheControl,
): BetaContentBlockParam[] {
  if (block.type === "text") {
    // The end of the history keeps the prompt's lifetime, so a message after a pause still reads the conversation.
    return [
      block.cache ? { type: "text", text: block.text, cache_control: control } : { type: "text", text: block.text },
    ];
  }
  if (block.type === "tool_use") return [{ type: "tool_use", id: block.id, name: block.name, input: block.input }];
  if (block.type === "tool_result") {
    const images = block.images ?? [];
    const content =
      images.length > 0 ? [{ type: "text" as const, text: block.content }, ...images.map(attachment)] : block.content;
    const result = { type: "tool_result" as const, tool_use_id: block.toolUseId, content };
    return [block.isError ? { ...result, is_error: true } : result];
  }
  // An opaque block goes back exactly as it came (thinking keeps its signature), and only to the provider that wrote
  // it: any other would refuse it.
  if (block.provider !== provider) return [];
  if (!keepThinking && isThinkingData(block.data)) return [];
  return [block.data as unknown as BetaContentBlockParam];
}

/**
 * The conversation as sent. Thinking from before the latest `restart` by this provider is left out (all thinking when
 * `withThinking` is false). Messages left with no blocks are dropped; the API joins the turns around them.
 */
export function toMessageParams(
  messages: ModelMessage[],
  provider: string,
  withThinking = true,
  control: CacheControl = FIVE_MINUTES,
): BetaMessageParam[] {
  let restartAt = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const content = messages[i]?.content;
    if (typeof content !== "string" && content?.some((block) => block.restart === provider)) {
      restartAt = i;
      break;
    }
  }
  const out: BetaMessageParam[] = [];
  messages.forEach((message, i) => {
    if (typeof message.content === "string") {
      out.push({ role: message.role, content: message.content });
      return;
    }
    const keepThinking = withThinking && i >= restartAt;
    const content = message.content.flatMap((block) => toBlockParams(block, provider, keepThinking, control));
    if (content.length > 0) out.push({ role: message.role, content });
  });
  return out;
}

/** A block of the reply in Orbit's terms; anything that is not text or a tool call is kept whole as `opaque`. */
export function fromContentBlock(block: BetaContentBlock, provider: string): ContentBlock {
  switch (block.type) {
    case "text":
      return { type: "text", text: block.text };
    case "tool_use":
      return {
        type: "tool_use",
        id: block.id,
        name: block.name,
        input: (block.input ?? {}) as Record<string, unknown>,
      };
    default:
      return { type: "opaque", provider, data: block as unknown as Record<string, unknown> };
  }
}
