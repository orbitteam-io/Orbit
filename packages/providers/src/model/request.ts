import { type ContentBlock, type ModelMessage, type ToolImage, toolImageChars } from "./blocks";

/** A block of the system prompt. `cache` puts a prompt-cache breakpoint after it. */
export interface SystemBlock {
  text: string;
  cache?: boolean;
  /** Read after the conversation instead (`ModelRequest.notes` carries it there). */
  after?: boolean;
}

export type SystemPrompt = string | SystemBlock[];

/** A tool the model may call. Providers never run tools: the callers do, through the Tool Gateway. */
export interface ToolSpec {
  name: string;
  description: string;
  /** The JSON Schema (an object) of the tool's input. */
  inputSchema: Record<string, unknown>;
  /**
   * The same in every run of the agent, whatever else loads. Stable tools go first and the rest after (each part
   * sorted by name), with a prompt-cache breakpoint after the last stable one where the provider takes it, so loading
   * a tool group keeps the cached tools before it.
   */
  stable?: boolean;
}

export interface ModelRequest {
  model: string;
  system: SystemPrompt;
  /** Starts with a `user` turn; the roles alternate. */
  messages: ModelMessage[];
  maxTokens: number;
  tools?: ToolSpec[];
  /** A JSON Schema the reply must follow (structured output): the reply's text is then JSON. */
  outputSchema?: Record<string, unknown>;
  /**
   * How much to reason, where the provider has the notion (else ignored; absent: the provider's default). `none` is
   * the least the model allows (its catalog `leastThinking`), else `low`; `xhigh` and `max` apply where the model
   * takes them (its catalog `efforts`), else `high` (`effortWithin`).
   */
  effort?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
  /**
   * `1h`: the stable prefix's breakpoints (stable tools, system blocks marked `cache`) last an hour where the provider
   * offers it (Anthropic's extended TTL, written at twice the input price); the conversation's tail keeps 5 minutes.
   * Absent: 5 minutes everywhere.
   */
  cacheTtl?: "1h";
  /**
   * What changes from run to run, read after the history: `text` follows the text of message `at` (the trigger's),
   * which then carries a cache point when history comes before it, and the system blocks marked `after` leave the
   * system. Absent: the system as it is.
   */
  notes?: { at: number; text: string };
  signal?: AbortSignal;
}

/** The request as an adapter sends it: `notes` after the trigger's own text, the `after` blocks out of the system. */
export function laidOut(request: ModelRequest): ModelRequest {
  const notes = request.notes;
  if (!notes || typeof request.system === "string") return request;
  const trigger = request.messages[notes.at];
  if (trigger?.role !== "user") return request;
  const blocks: ContentBlock[] =
    typeof trigger.content === "string" ? [{ type: "text", text: trigger.content }] : [...trigger.content];
  const end = blocks.at(-1);
  // History before the trigger: the cache point goes at the end of the trigger's own words.
  if (notes.at > 0 && end?.type === "text") blocks[blocks.length - 1] = { ...end, cache: true };
  const messages = request.messages.map((message, i) =>
    i === notes.at
      ? { role: message.role, content: [...blocks, { type: "text" as const, text: notes.text }] }
      : message,
  );
  return { ...request, system: request.system.filter((block) => !block.after), messages };
}

/** A system prompt as one text (for providers without blocks, and for tests). */
export function systemText(system: SystemPrompt): string {
  if (typeof system === "string") return system;
  return system.map((block) => block.text).join("\n\n");
}

/** Tools in the order providers send them: stable ones first, then the rest, each part sorted by name. */
export function stableToolsFirst<T extends Pick<ToolSpec, "name" | "stable">>(tools: readonly T[]): T[] {
  const sorted = [...tools].sort((a, b) => a.name.localeCompare(b.name));
  const stable = sorted.filter((tool) => tool.stable);
  const others = sorted.filter((tool) => !tool.stable);
  return [...stable, ...others];
}

/** A rough token count (about four characters a token), only for when the provider gave none. */
export const estimateTokens = (chars: number) => Math.ceil(chars / 4);

/** A message's blocks in characters: their JSON, with each picture as `IMAGE_CHARS` and a PDF by its pages. */
export function blocksChars(content: ContentBlock[]): number {
  let files = 0;
  const json = JSON.stringify(content, (key, value) => {
    if (key !== "images" || !Array.isArray(value)) return value;
    for (const image of value as ToolImage[]) files += toolImageChars(image);
    return undefined;
  });
  return json.length + files;
}

/** A request's prompt in characters (system, messages, tools), for estimates. */
export function promptChars(request: Pick<ModelRequest, "system" | "messages" | "tools">): number {
  const system =
    typeof request.system === "string"
      ? request.system.length
      : request.system.reduce((sum, block) => sum + block.text.length, 0);
  let messages = 0;
  for (const message of request.messages) {
    messages += typeof message.content === "string" ? message.content.length : blocksChars(message.content);
  }
  const tools = request.tools ? JSON.stringify(request.tools).length : 0;
  return system + messages + tools;
}
