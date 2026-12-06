import type { ImageCallOptions, ImageRequest, ImageResult } from "../images";
import type { ContentBlock } from "./blocks";
import type { ModelRequest } from "./request";

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Of `cacheWriteTokens`, those written to the 1-hour cache (`cacheTtl`), which cost more; absent: none. */
  cacheWriteLongTokens?: number;
}

export type StopReason = "end_turn" | "max_tokens" | "refusal" | "tool_use" | "other";

export interface ModelResult {
  /** The text blocks, joined. */
  text: string;
  /** Every block of the reply in order: text, tool calls, opaque provider blocks. */
  content: ContentBlock[];
  /** The model that answered, which a server-side fallback can change. */
  model: string;
  stopReason: StopReason;
  usage: ModelUsage;
  /** What the provider says the call cost (OpenRouter's `usage.cost`); absent: the catalog prices it. */
  costNanoUsd?: number;
  /** Thinking sent back that the call went without (Anthropic): the blocks dropped, by reason, or the refusal. */
  thinking?: { dropped?: Record<string, number>; refused?: string };
  /** Tool results' pictures or PDFs were left out, since the connection takes text only (`withoutImages`). */
  imagesLeftOut?: true;
}

/**
 * A workspace's own model endpoint (ADR 0146). `baseURL` is what that API's SDK takes: `https://host/v1` for Chat
 * Completions (`openai`), `https://host/anthropic` (no `/v1`) for Anthropic Messages.
 */
export interface Endpoint {
  style: "openai" | "anthropic";
  baseURL: string;
}

export interface StreamOptions {
  apiKey: string;
  /** Account scoping some providers need (Anthropic's `anthropic-workspace-id`). */
  workspaceId?: string;
  /** OpenAI's organization and project headers, when the key needs them. */
  organization?: string;
  project?: string;
  /** The workspace's own endpoint the call goes to (the `custom` provider, ADR 0146). */
  endpoint?: Endpoint;
  /**
   * The conversation the call belongs to, the same on all its calls and never a secret, for an endpoint that routes
   * and caches by it (OpenCode's `x-opencode-session`). Absent: each call stands alone.
   */
  session?: string;
  /** Each fragment of text as it is generated. */
  onDelta(text: string): void;
  /**
   * A progress note the model wrote between calls that the API keeps apart from the reply (Claude's progress
   * updates, OpenAI's reasoning summaries), whole, as each one ends. Never part of `text`.
   */
  onNote?(text: string): void;
}

export interface ModelProvider {
  readonly id: string;
  stream(request: ModelRequest, options: StreamOptions): Promise<ModelResult>;
  /** A request's exact input tokens, from the provider's API. Optional: callers estimate without it. */
  countTokens?(
    request: ModelRequest,
    options: { apiKey: string; workspaceId?: string; organization?: string; project?: string },
  ): Promise<number>;
  /** Pictures from a prompt (ADR 0197) where the provider has an image API; `model` is the provider's own id. */
  generateImage?(request: ImageRequest, options: ImageCallOptions): Promise<ImageResult>;
  /**
   * The most output tokens `model` takes, as the provider's model list says (a workspace endpoint's `GET /models`),
   * or null. Optional: the gateway then learns the limit from a refusal (`outputCapRefusal`).
   */
  outputLimit?(model: string, options: Pick<StreamOptions, "apiKey" | "endpoint">): Promise<number | null>;
}
