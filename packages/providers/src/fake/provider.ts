import {
  type ImageCallOptions,
  type ImageRequest,
  type ImageResult,
  type ImageUsage,
  MAX_IMAGES_PER_REQUEST,
} from "../images";
import {
  type ContentBlock,
  type Endpoint,
  type ModelProvider,
  type ModelRequest,
  type ModelResult,
  type ModelUsage,
  type PartialUsage,
  ProviderError,
  promptChars,
  type StopReason,
  systemText,
  textOf,
} from "../types";
import { fakeImagePng } from "./picture";

export interface FakeReply {
  chunks: string[];
  /** Progress notes, kept apart from the text (`StreamOptions.onNote`) and sent before it. */
  notes?: string[];
  /** Tool calls after the text; the stop reason is then `tool_use` unless set. */
  toolUses?: { id?: string; name: string; input: Record<string, unknown> }[];
  /** Provider blocks returned first (a fake thinking block, say). */
  opaque?: Record<string, unknown>[];
  usage?: Partial<ModelUsage>;
  stopReason?: StopReason;
  /** Another model answering (a server-side fallback). */
  model?: string;
  /** Thinking the call went without (`ModelResult.thinking`). */
  thinking?: ModelResult["thinking"];
  /** What the provider says the call cost (as OpenRouter reports it). */
  costNanoUsd?: number;
  /** The connection left tool results' pictures out (`ModelResult.imagesLeftOut`). */
  imagesLeftOut?: true;
  /** Fail once `chunks` are streamed; `inputTokens` is the start-of-stream usage (null: the stream died before it). */
  failMidStream?: { error?: string; retryable?: boolean; inputTokens: number | null };
  /**
   * Waited for after the first chunk while the test cancels. If the request's signal is aborted by then, the stream
   * ends as a real abort does: `request aborted`, with the usage so far.
   */
  hold?: Promise<unknown>;
}

export interface FakeCall {
  request: ModelRequest;
  apiKey: string;
  workspaceId?: string;
  endpoint?: Endpoint;
  session?: string;
}

/** A scripted answer to an image call (`createFakeProvider`'s `image`). */
export interface FakeImageReply {
  /** Pictures made (default: all asked); fewer than asked, with `error`, is a call that failed midway. */
  count?: number;
  usage?: ImageUsage;
  /** What the provider says the call cost. */
  costNanoUsd?: number;
  model?: string;
  /** What stopped the rest, after `count` pictures. */
  error?: ProviderError;
  /** Waited for before answering, so a test can look at the request in flight. */
  hold?: Promise<unknown>;
}

export interface FakeImageCall {
  request: Omit<ImageRequest, "signal">;
  apiKey: string;
  endpoint?: Endpoint;
}

/** What a stream had received when it stopped: no output tokens counted yet. */
const soFar = (inputTokens: number | null, outputChars: number): PartialUsage => ({
  inputTokens,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: null,
  outputChars,
});

/** The default reply: "Echo: " and the first 40 characters of the last message, in three chunks. */
const echoOf = (last: string): FakeReply => ({ chunks: ["Echo: ", last.slice(0, 40), "."] });

/**
 * A provider for tests, in memory with no network. It echoes the last message unless `reply` scripts an answer or an
 * error, and records every call, the decrypted key included, so a test can check the gateway used the right
 * credential. Pictures (ADR 0197) are every one asked for, drawn by `fakeImagePng`, unless `image` scripts them.
 */
export function createFakeProvider(
  reply?: (request: ModelRequest, call: number) => FakeReply | Error,
  options: { image?: (request: ImageRequest, call: number) => FakeImageReply | Error } = {},
) {
  const calls: FakeCall[] = [];
  const countCalls: ModelRequest[] = [];
  const imageCalls: FakeImageCall[] = [];
  let toolNumber = 0;

  const resultOf = (request: ModelRequest, script: FakeReply, last: string, text: string): ModelResult => {
    const content: ContentBlock[] = [];
    for (const data of script.opaque ?? []) content.push({ type: "opaque", provider: "anthropic", data });
    if (text) content.push({ type: "text", text });
    for (const call of script.toolUses ?? []) {
      content.push({
        type: "tool_use",
        id: call.id ?? `toolu_fake_${++toolNumber}`,
        name: call.name,
        input: call.input,
      });
    }
    const usage = script.usage;
    return {
      text,
      content,
      model: script.model ?? request.model,
      stopReason: script.stopReason ?? (script.toolUses?.length ? "tool_use" : "end_turn"),
      usage: {
        inputTokens: usage?.inputTokens ?? Math.ceil((systemText(request.system).length + last.length) / 4),
        outputTokens: usage?.outputTokens ?? Math.ceil(text.length / 4),
        cacheReadTokens: usage?.cacheReadTokens ?? 0,
        cacheWriteTokens: usage?.cacheWriteTokens ?? 0,
      },
      ...(script.costNanoUsd !== undefined ? { costNanoUsd: script.costNanoUsd } : {}),
      ...(script.thinking ? { thinking: script.thinking } : {}),
      ...(script.imagesLeftOut ? { imagesLeftOut: script.imagesLeftOut } : {}),
    };
  };

  const provider: ModelProvider & {
    calls: FakeCall[];
    countCalls: ModelRequest[];
    imageCalls: FakeImageCall[];
    generateImage(request: ImageRequest, options: ImageCallOptions): Promise<ImageResult>;
  } = {
    id: "anthropic",
    calls,
    countCalls,
    imageCalls,
    async stream(request, { apiKey, workspaceId, endpoint, session, onDelta, onNote }): Promise<ModelResult> {
      calls.push({
        request: structuredClone({ ...request, signal: undefined }),
        apiKey,
        workspaceId,
        ...(endpoint ? { endpoint } : {}),
        ...(session ? { session } : {}),
      });
      const scripted = reply?.(request, calls.length);
      if (scripted instanceof Error) throw scripted;
      const lastMessage = request.messages.at(-1);
      const last = lastMessage ? textOf(lastMessage.content) : "";
      const script = scripted ?? echoOf(last);
      for (const note of script.notes ?? []) onNote?.(note);
      let sent = 0;
      for (let i = 0; i < script.chunks.length; i++) {
        await Promise.resolve();
        if (request.signal?.aborted) break;
        const piece = script.chunks[i] as string;
        onDelta(piece);
        sent += piece.length;
        if (i === 0 && script.hold) await script.hold;
      }
      if (request.signal?.aborted) throw new ProviderError("request aborted", false, undefined, soFar(100, sent));
      const text = script.chunks.join("");
      const broke = script.failMidStream;
      if (broke) {
        const partial = soFar(broke.inputTokens, text.length);
        throw new ProviderError(broke.error ?? "stream broke", broke.retryable ?? true, 500, partial);
      }
      return resultOf(request, script, last, text);
    },
    async countTokens(request) {
      countCalls.push(request);
      return Math.ceil(promptChars(request) / 4);
    },
    async generateImage(request, { apiKey, endpoint }): Promise<ImageResult> {
      const { signal, ...asked } = request;
      imageCalls.push({ request: structuredClone(asked), apiKey, ...(endpoint ? { endpoint } : {}) });
      const scripted = options.image?.(request, imageCalls.length);
      if (scripted instanceof Error) throw scripted;
      if (scripted?.hold) await scripted.hold;
      if (signal?.aborted) throw new ProviderError("request aborted", false);
      const wanted = Math.max(1, Math.min(MAX_IMAGES_PER_REQUEST, Math.floor(request.count)));
      const made = Math.max(0, Math.min(wanted, scripted?.count ?? wanted));
      const images = Array.from({ length: made }, (_, i) => ({
        mediaType: "image/png",
        bytes: fakeImagePng(request.prompt, request.aspect, i),
      }));
      return {
        images,
        ...(scripted?.model ? { model: scripted.model } : {}),
        ...(scripted?.usage ? { usage: scripted.usage } : {}),
        ...(scripted?.costNanoUsd !== undefined ? { costNanoUsd: scripted.costNanoUsd } : {}),
        ...(scripted?.error ? { error: scripted.error } : {}),
      };
    },
  };
  return provider;
}

export type FakeProvider = ReturnType<typeof createFakeProvider>;
