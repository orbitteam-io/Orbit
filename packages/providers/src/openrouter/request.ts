import OpenAI from "openai";
import { effortWithin, type ModelInfo, modelInfo } from "../catalog";
import { type ContentBlock, type ModelMessage, type ModelRequest, stableToolsFirst, withoutImages } from "../types";
import { EFFORTS, type Effort } from "./address";

type SystemPart = { type: "text"; text: string; cache_control?: { type: "ephemeral"; ttl?: "1h" } };
type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

export type ChatMessage =
  | { role: "system"; content: SystemPart[] }
  | { role: "user"; content: string }
  | { role: "tool"; tool_call_id: string; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[]; reasoning_details?: unknown[] };

const isEffort = (value: unknown): value is Effort => EFFORTS.includes(value as Effort);

/** Claude through OpenRouter, by id: the one family that caches only where it is told to. */
const isClaude = (model: string) => /^~?anthropic\//.test(model);

/**
 * The `reasoning` to send: the effort the model takes nearest to the one asked (a tie goes to the stronger), and
 * thinking off only for a model that can stop.
 */
export function reasoningFor(
  effort: ModelRequest["effort"],
  info: ModelInfo | undefined,
): { effort: Effort } | { enabled: false } | undefined {
  if (!effort || !info) return undefined;
  const canStop = info.leastThinking === "off";
  if (!info.reasoning) return effort === "none" && canStop ? { enabled: false } : undefined;
  const offered = (info.efforts ?? EFFORTS).filter((e): e is Effort => isEffort(e) && (e !== "none" || canStop));
  const target = EFFORTS.indexOf(effort === "none" && !canStop ? "minimal" : effort);
  const distance = (e: Effort) => Math.abs(EFFORTS.indexOf(e) - target);
  // The first of the closest wins: the model's list goes strongest first.
  const chosen = offered.reduce<Effort | undefined>(
    (best, e) => (best === undefined || distance(e) < distance(best) ? e : best),
    undefined,
  );
  return chosen ? { effort: chosen } : undefined;
}

/** The system blocks as one system message's parts; Claude's cache breakpoints marked (an hour with `cacheTtl`). */
function systemParts(request: ModelRequest, claude: boolean): SystemPart[] {
  const blocks = typeof request.system === "string" ? [{ text: request.system, cache: true }] : request.system;
  const marker = { type: "ephemeral" as const, ...(request.cacheTtl === "1h" ? { ttl: "1h" as const } : {}) };
  const parts: SystemPart[] = [];
  for (const block of blocks) {
    if (block.text.length === 0) continue;
    // The other models cache a prompt's prefix on their own.
    parts.push(
      claude && block.cache
        ? { type: "text", text: block.text, cache_control: marker }
        : { type: "text", text: block.text },
    );
  }
  return parts;
}

/** An assistant turn: its text, its tool calls and its own reasoning details, sent back unchanged. */
function assistantTurn(blocks: ContentBlock[], text: string): ChatMessage {
  const calls: ToolCall[] = [];
  const details: unknown[] = [];
  for (const block of blocks) {
    if (block.type === "tool_use") {
      calls.push({
        id: block.id,
        type: "function",
        function: { name: block.name, arguments: JSON.stringify(block.input) },
      });
    } else if (block.type === "opaque" && block.provider === "openrouter" && Array.isArray(block.data.details)) {
      // Another provider's reasoning can't be replayed here.
      details.push(...block.data.details);
    }
  }
  const hasCalls = calls.length > 0;
  return {
    role: "assistant",
    content: text || (hasCalls ? null : ""),
    ...(hasCalls ? { tool_calls: calls } : {}),
    ...(details.length > 0 ? { reasoning_details: details } : {}),
  };
}

/** The conversation as Chat Completions messages. Pictures are left out for every model (`withoutImages`). */
export function chatMessages(request: ModelRequest, claude: boolean): ChatMessage[] {
  const system = systemParts(request, claude);
  const out: ChatMessage[] = system.length > 0 ? [{ role: "system", content: system }] : [];
  const turns: ModelMessage[] = withoutImages(request.messages, request.model);
  for (const turn of turns) {
    const blocks: ContentBlock[] =
      typeof turn.content === "string" ? [{ type: "text", text: turn.content }] : turn.content;
    const words: string[] = [];
    for (const block of blocks) if (block.type === "text" && block.text) words.push(block.text);
    const text = words.join("\n\n");
    if (turn.role === "assistant") {
      out.push(assistantTurn(blocks, text));
      continue;
    }
    // A user turn: the tool results first, as `tool` messages, then the person's words.
    for (const block of blocks) {
      if (block.type !== "tool_result") continue;
      const content = block.isError ? `ERROR: ${block.content}` : block.content;
      out.push({ role: "tool", tool_call_id: block.toolUseId, content });
    }
    if (text) out.push({ role: "user", content: text });
  }
  return out;
}

/** The request as a streamed Chat Completions body, for OpenRouter or (`compatible`) a workspace's own endpoint. */
export function chatBody(request: ModelRequest, compatible: boolean): Record<string, unknown> {
  const claude = !compatible && isClaude(request.model);
  const body: Record<string, unknown> = {
    model: request.model,
    messages: chatMessages(request, claude),
    max_tokens: request.maxTokens,
    stream: true,
  };
  if (request.tools && request.tools.length > 0) {
    // The stable tools first: every model's prefix cache keeps them when a tool group loads.
    body.tools = stableToolsFirst(request.tools).map((tool) => ({
      type: "function",
      function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
    }));
  }
  if (!compatible) {
    const reasoning = reasoningFor(request.effort, modelInfo(request.model));
    if (reasoning) body.reasoning = reasoning;
  } else if (request.effort && request.effort !== "none") {
    // A workspace endpoint takes Chat Completions' own `reasoning_effort` (OpenAI, vLLM, LiteLLM, most gateways).
    // `none` is left out, since not every model can turn thinking off.
    const effort = effortWithin(request.effort);
    if (effort) body.reasoning_effort = effort;
  }
  if (request.outputSchema) {
    body.response_format = {
      type: "json_schema",
      json_schema: { name: "output", strict: true, schema: request.outputSchema },
    };
    // OpenRouter sends it only to an upstream that honors the schema.
    if (!compatible) body.provider = { require_parameters: true };
  }
  // Plain Chat Completions reports usage only when asked.
  if (compatible) body.stream_options = { include_usage: true };
  // Claude's automatic caching also covers the conversation growing in a tool loop.
  if (claude) body.cache_control = { type: "ephemeral" };
  return body;
}

/** Our effort scale, weakest first: an endpoint's refusal is read against it. */
const OUR_SCALE = ["none", "low", "medium", "high", "xhigh", "max"];

/**
 * Among the efforts an endpoint takes, the one nearest `wanted`, the stronger on a tie, so it never thinks less than
 * asked. Values off our scale are passed over; when `wanted` is off it, the first known value stands.
 */
export function nearestEffort(wanted: string, supported: readonly string[]): string | undefined {
  const rank = (value: string) => OUR_SCALE.indexOf(value);
  const target = rank(wanted);
  const [first, ...rest] = supported.filter((value) => rank(value) >= 0);
  if (first === undefined || target < 0) return first;
  let best = first;
  for (const value of rest) {
    const gap = Math.abs(rank(value) - target);
    const bestGap = Math.abs(rank(best) - target);
    if (gap < bestGap || (gap === bestGap && rank(value) > rank(best))) best = value;
  }
  return best;
}

/**
 * The effort a compatible endpoint's 400 refused and the ones it lists, when it says. Mistral, for one, has no
 * `medium`: `reasoning_effort 'medium' is not supported for this model; supported values: ['none', 'low', 'high']`.
 */
export function effortRefusal(error: unknown): { wanted: string; supported: string[] } | undefined {
  if (!(error instanceof OpenAI.APIError) || error.status !== 400) return undefined;
  const wanted = /reasoning_effort\s+['"]?([a-z]+)['"]?\s+is not supported/i.exec(error.message)?.[1];
  const listed = /supported values?:\s*\[?([^\]\n]+?)\]?\s*$/im.exec(error.message)?.[1];
  if (!wanted || !listed) return undefined;
  const unquote = (value: string) =>
    value
      .trim()
      .replace(/^['"]|['"]$/g, "")
      .toLowerCase();
  const supported = listed
    .split(",")
    .map(unquote)
    .filter((value) => value.length > 0);
  if (supported.length === 0) return undefined;
  return { wanted: wanted.toLowerCase(), supported };
}
