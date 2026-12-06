import { usdToNanoUsd } from "../catalog";
import { type ContentBlock, type ModelUsage, ProviderError, type StopReason } from "../types";
import { objectOf, type Raw } from "./address";

/** OpenRouter's usage, with what it charged in credits (US dollars). */
export interface ChatUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
  cost?: number;
  is_byok?: boolean;
  cost_details?: { upstream_inference_cost?: number | null };
}

type ToolCallPiece = { index?: number; id?: string; function?: { name?: string; arguments?: unknown } };

/** One streamed chunk, as loosely as servers send it. */
export interface ChatChunk {
  model?: string;
  usage?: ChatUsage;
  choices?: {
    finish_reason?: string | null;
    delta?: { content?: string | null; tool_calls?: ToolCallPiece[]; reasoning_details?: Raw[] };
  }[];
}

/** Prompt tokens less the cached and the cache-written ones, so each is priced at its own rate. */
export function usageOf(usage: ChatUsage): ModelUsage {
  const cacheRead = usage.prompt_tokens_details?.cached_tokens ?? 0;
  const cacheWrite = usage.prompt_tokens_details?.cache_write_tokens ?? 0;
  return {
    inputTokens: Math.max(0, (usage.prompt_tokens ?? 0) - cacheRead - cacheWrite),
    outputTokens: usage.completion_tokens ?? 0,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
  };
}

/** What a call cost: OpenRouter's charge, plus the upstream's when the person's own provider key served it. */
export function costOf(usage: ChatUsage): number | undefined {
  const charged = usage.cost;
  if (typeof charged !== "number" || !Number.isFinite(charged) || charged < 0) return undefined;
  const upstream = usage.is_byok ? (usage.cost_details?.upstream_inference_cost ?? 0) : 0;
  const extra = Number.isFinite(upstream) && upstream > 0 ? upstream : 0;
  return usdToNanoUsd(charged + extra);
}

/** Pieces of a detail that grow as they stream; every other field takes its latest value. */
const GROWING = new Set(["text", "summary", "data"]);

/** How a stop the server named reads, unless a tool call decides it. */
const ENDINGS: Record<string, StopReason> = { length: "max_tokens", content_filter: "refusal", stop: "end_turn" };

/**
 * A streamed reply put back together: its text, its tool calls (by index, or by id where a server leaves the index
 * out) and its `reasoning_details` merged by index and type. `chars` counts what arrived, for a failure's partial.
 */
export class ChatReply {
  model: string;
  usage: ChatUsage | undefined;
  finish: string | undefined;
  text = "";
  chars = 0;
  private readonly calls: { id: string; name: string; args: string }[] = [];
  private readonly details: Raw[] = [];

  constructor(
    model: string,
    private readonly onText: (text: string) => void,
  ) {
    this.model = model;
  }

  take(chunk: ChatChunk) {
    if (typeof chunk.model === "string" && chunk.model) this.model = chunk.model;
    if (chunk.usage) this.usage = chunk.usage;
    const choice = chunk.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) this.finish = choice.finish_reason;
    const delta = choice.delta;
    if (typeof delta?.content === "string" && delta.content) {
      this.text += delta.content;
      this.chars += delta.content.length;
      this.onText(delta.content);
    }
    for (const piece of delta?.tool_calls ?? []) this.addCall(piece);
    for (const detail of delta?.reasoning_details ?? []) {
      if (!objectOf(detail)) continue;
      this.addDetail(detail);
      this.chars += JSON.stringify(detail).length;
    }
  }

  /** Where a tool call piece goes: its index; else a known id's call, a new call for a new id, or the last one. */
  private slotOf(tc: ToolCallPiece): number {
    if (tc.index !== undefined && tc.index !== null) return tc.index;
    const known = tc.id ? this.calls.findIndex((call) => call?.id === tc.id) : -1;
    if (known >= 0) return known;
    if (tc.id && this.calls.length > 0) return this.calls.length;
    return Math.max(this.calls.length - 1, 0);
  }

  // `tc.id` is read first so that a piece that is not an object fails with the same message as before this module
  // was split out (an engine message naming that expression).
  private addCall(tc: ToolCallPiece) {
    const id = tc.id;
    const slot = this.slotOf(tc);
    const call = this.calls[slot] ?? { id: "", name: "", args: "" };
    this.calls[slot] = call;
    if (id) call.id = id;
    if (tc.function?.name) call.name = tc.function.name;
    // A few servers send the arguments as an object instead of JSON text.
    const args = tc.function?.arguments;
    let more = "";
    if (typeof args === "string") more = args;
    else if (args && typeof args === "object") more = JSON.stringify(args);
    if (!more) return;
    call.args += more;
    this.chars += more.length;
  }

  private addDetail(detail: Raw) {
    const same =
      typeof detail.index === "number"
        ? this.details.find((kept) => kept.index === detail.index && kept.type === detail.type)
        : undefined;
    if (!same) {
      this.details.push({ ...detail });
      return;
    }
    for (const [key, value] of Object.entries(detail)) {
      if (value === null || value === undefined || value === "") continue;
      same[key] = GROWING.has(key) && typeof same[key] === "string" ? `${same[key]}${value}` : value;
    }
  }

  /** The reply as neutral blocks: reasoning first, then the text, then the tool calls. Broken arguments fail it. */
  content(): ContentBlock[] {
    const blocks: ContentBlock[] = [];
    if (this.details.length > 0)
      blocks.push({ type: "opaque", provider: "openrouter", data: { details: this.details } });
    if (this.text) blocks.push({ type: "text", text: this.text });
    this.calls.forEach((call, slot) => {
      if (!call) return;
      let input: Record<string, unknown>;
      try {
        input = (call.args ? JSON.parse(call.args) : {}) as Record<string, unknown>;
      } catch (error) {
        throw new ProviderError(`could not read the model's reply: ${(error as Error).message}`, true);
      }
      blocks.push({ type: "tool_use", id: call.id || `call_${slot}`, name: call.name, input });
    });
    return blocks;
  }

  stopReason(content: ContentBlock[]): StopReason {
    if (content.some((block) => block.type === "tool_use")) return "tool_use";
    const finish = this.finish;
    const named = finish !== undefined && Object.hasOwn(ENDINGS, finish) ? ENDINGS[finish] : undefined;
    return named ?? "other";
  }
}
