import {
  type ContentBlock,
  type ModelMessage,
  type SystemBlock,
  type ToolSpec,
  toolImageChars,
} from "@cyryx-orbit/providers";

/**
 * Characters per token of the estimate. Real tokenizers give about 3.5 to 4 for prose and 2.5 to 3 for code and
 * JSON, which is most of what tool results are; 3 compacts a little early rather than overflow.
 */
export const CHARS_PER_TOKEN = 3;
/** What each message and block adds besides its text: role markers, ids, JSON structure. */
const OVERHEAD_CHARS = 16;
/** Left free besides the output tokens: the estimate's error, and what the provider adds (the tool-use prompt). */
export const CONTEXT_MARGIN = 0.05;
/**
 * Past this, old results go even when the window has room, since every turn sends the whole context again (cost).
 * An agent's own limit (`agents.context_tokens`) replaces it: whoever chose a million tokens chose to pay for them.
 */
export const MAX_CONTEXT_TOKENS = 500_000;

export type ToolResultBlock = Extract<ContentBlock, { type: "tool_result" }>;

/** A tool result's size: its text and its pictures as the request carries them. */
export const resultChars = (block: ToolResultBlock) =>
  block.content.length + (block.images ?? []).reduce((sum, image) => sum + toolImageChars(image), 0);

function blockChars(block: ContentBlock) {
  switch (block.type) {
    case "text":
      return block.text.length;
    case "tool_use":
      return block.name.length + JSON.stringify(block.input).length;
    case "tool_result":
      return resultChars(block);
    default:
      return JSON.stringify(block.data).length;
  }
}

/** A request's input tokens, estimated: its system blocks', messages' and tool schemas' characters over `CHARS_PER_TOKEN`. */
export function estimateRequestTokens(request: {
  system: SystemBlock[];
  messages: ModelMessage[];
  tools?: Pick<ToolSpec, "name" | "description" | "inputSchema">[];
}): number {
  let chars = 0;
  for (const block of request.system) chars += block.text.length;
  for (const message of request.messages) {
    chars += OVERHEAD_CHARS;
    if (typeof message.content === "string") {
      chars += message.content.length;
      continue;
    }
    for (const block of message.content) chars += OVERHEAD_CHARS + blockChars(block);
  }
  for (const tool of request.tools ?? []) {
    chars += OVERHEAD_CHARS + tool.name.length + tool.description.length + JSON.stringify(tool.inputSchema).length;
  }
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

/** The input a request may carry: the window less the output and the margin, and never past `maxTokens`. */
export const contextBudgetTokens = (windowTokens: number, maxOutputTokens: number, maxTokens = MAX_CONTEXT_TOKENS) => {
  const room = windowTokens - maxOutputTokens - Math.ceil(windowTokens * CONTEXT_MARGIN);
  return Math.min(maxTokens, Math.max(0, room));
};

/** Whether a message carries tool results. */
export const hasToolResult = (message: ModelMessage) =>
  typeof message.content !== "string" && message.content.some((block) => block.type === "tool_result");

/** The last message that matches, by index, or -1. */
export function lastMatching(messages: ModelMessage[], match: (message: ModelMessage) => boolean) {
  for (let index = messages.length - 1; index >= 0; index--) {
    if (match(messages[index] as ModelMessage)) return index;
  }
  return -1;
}
