import type {
  FunctionTool,
  Response,
  ResponseFunctionCallOutputItemList,
  ResponseInputItem,
  ResponseOutputItem,
} from "openai/resources/responses/responses";
import {
  type ContentBlock,
  type ModelMessage,
  type ModelRequest,
  type ModelResult,
  PDF_MEDIA_TYPE,
  type StopReason,
  stableToolsFirst,
} from "../types";

type ToolResult = Extract<ContentBlock, { type: "tool_result" }>;
type Attachment = NonNullable<ToolResult["images"]>[number];

/** The request's tools as Responses API functions, cache-stable ones first. Schemas go as given (`strict: false`). */
export function toolsFor(request: ModelRequest): FunctionTool[] {
  const ordered = stableToolsFirst(request.tools ?? []);
  return ordered.map(
    (tool): FunctionTool => ({
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
      strict: false,
    }),
  );
}

/** An attachment inside a tool's output: a PDF as an input file, anything else as an input image. */
function attachmentPart(file: Attachment): ResponseFunctionCallOutputItemList[number] {
  if (file.mediaType === PDF_MEDIA_TYPE) {
    return {
      type: "input_file",
      filename: file.name ?? "file.pdf",
      file_data: `data:${PDF_MEDIA_TYPE};base64,${file.data}`,
    };
  }
  return { type: "input_image", image_url: `data:${file.mediaType};base64,${file.data}`, detail: "auto" };
}

/** A tool's answer: plain text alone, or a list with the text first when it carries files. Errors say so first. */
function toolOutput(result: ToolResult): ResponseInputItem {
  const text = result.isError ? `ERROR: ${result.content}` : result.content;
  const files = result.images ?? [];
  return {
    type: "function_call_output",
    call_id: result.toolUseId,
    output: files.length === 0 ? text : [{ type: "input_text", text }, ...files.map(attachmentPart)],
  };
}

/** One neutral block as an input item, or nothing for what this API can't take back. */
function itemOf(role: ModelMessage["role"], block: ContentBlock): ResponseInputItem | undefined {
  switch (block.type) {
    case "text":
      return { role, content: block.text };
    case "tool_use":
      return { type: "function_call", call_id: block.id, name: block.name, arguments: JSON.stringify(block.input) };
    case "tool_result":
      return toolOutput(block);
    case "opaque":
      // Only OpenAI's own reasoning items are replayed; another provider's (Anthropic's thinking) is left out.
      return block.provider === "openai" ? (block.data as unknown as ResponseInputItem) : undefined;
    default:
      return undefined;
  }
}

/** The conversation as Responses API input items, one item per block, in order. */
export function inputItems(messages: ModelMessage[]): ResponseInputItem[] {
  return messages.flatMap((message): ResponseInputItem[] => {
    if (typeof message.content === "string") return [{ role: message.role, content: message.content }];
    const items: ResponseInputItem[] = [];
    for (const block of message.content) {
      const item = itemOf(message.role, block);
      if (item) items.push(item);
    }
    return items;
  });
}

/** A function call's arguments as an object: empty when the model left them empty or broken. */
function argumentsOf(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw || "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Why the reply ended: a refusal over everything, then a tool call, then the response's own status. */
function endOf(response: Response, refused: boolean, calledTool: boolean): StopReason {
  if (refused) return "refusal";
  if (calledTool) return "tool_use";
  if (response.status === "incomplete" && response.incomplete_details?.reason === "max_output_tokens") {
    return "max_tokens";
  }
  return response.status === "completed" ? "end_turn" : "other";
}

/** The response's output as neutral blocks, with its usage split so cached and cache-written tokens price apart. */
export function resultOf(response: Response): ModelResult {
  const content: ContentBlock[] = [];
  let refused = false;
  for (const item of response.output as ResponseOutputItem[]) {
    if (item.type === "message") {
      for (const part of item.content) {
        if (part.type === "refusal") refused = true;
        else if (part.type === "output_text") content.push({ type: "text", text: part.text });
      }
    } else if (item.type === "function_call") {
      content.push({ type: "tool_use", id: item.call_id, name: item.name, input: argumentsOf(item.arguments) });
    } else if (item.type === "reasoning") {
      // Kept whole (with its encrypted content) to be sent back unchanged on the next turn.
      content.push({ type: "opaque", provider: "openai", data: item as unknown as Record<string, unknown> });
    }
  }
  const usage = response.usage;
  const details = usage?.input_tokens_details as { cached_tokens?: number; cache_write_tokens?: number } | undefined;
  const cacheRead = details?.cached_tokens ?? 0;
  const cacheWrite = details?.cache_write_tokens ?? 0;
  const calledTool = content.some((block) => block.type === "tool_use");
  let text = "";
  for (const block of content) if (block.type === "text") text += block.text;
  return {
    text,
    content,
    model: response.model,
    stopReason: endOf(response, refused, calledTool),
    usage: {
      // `input_tokens` counts cached and cache-written tokens too.
      inputTokens: Math.max(0, (usage?.input_tokens ?? 0) - cacheRead - cacheWrite),
      outputTokens: usage?.output_tokens ?? 0,
      cacheReadTokens: cacheRead,
      cacheWriteTokens: cacheWrite,
    },
  };
}
