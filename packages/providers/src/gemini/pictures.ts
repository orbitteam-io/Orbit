/**
 * Pictures over the Interactions API (ADR 0197). Each call asks for one picture (an image `response_format` with
 * aspect and size; the prompt and any references as input items), so `count` pictures take `count` calls in a row. A
 * prompt Google blocks, by one of its safety codes or by answering in words without a picture, is
 * `imageBlockedError`. If a call fails after some pictures arrived, those are returned with the failure in `error`.
 */
import {
  decodeImage,
  type ImageRequest,
  type ImageResult,
  type ImageUsage,
  imageBlockedError,
  MAX_IMAGES_PER_REQUEST,
  type MadeImage,
} from "../images";
import { ProviderError } from "../types";
import { errorOf, type GoogleError, isBlocked } from "./errors";
import type { Step, Usage } from "./wire";

export const INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";

/** The pictures (base64) and words in an answer, from its `model_output` steps or the older shapes' fields. */
function contentsOf(answer: Record<string, unknown>): { images: string[]; text: string } {
  const images: string[] = [];
  const words: string[] = [];
  const read = (item: unknown) => {
    if (!item || typeof item !== "object") return;
    const o = item as Record<string, unknown>;
    if ((o.type === "image" || o.type === "output_image") && typeof o.data === "string") images.push(o.data);
    else if (o.type === "text" && typeof o.text === "string") words.push(o.text);
    const nested = o.output_image as Record<string, unknown> | undefined;
    if (nested && typeof nested.data === "string") images.push(nested.data);
  };
  for (const step of Array.isArray(answer.steps) ? answer.steps : []) {
    if (!step || typeof step !== "object" || (step as Step).type !== "model_output") continue;
    const content = (step as Step).content;
    if (Array.isArray(content)) content.forEach(read);
    else read(content);
  }
  // Earlier versions of the API answered with `outputs`, or a bare `output_image`.
  if (images.length === 0) {
    for (const item of Array.isArray(answer.outputs) ? answer.outputs : []) read(item);
    read(answer);
  }
  return { images, text: words.join("").trim() };
}

async function post(http: typeof fetch, body: unknown, apiKey: string, signal?: AbortSignal): Promise<Response> {
  try {
    return await http(INTERACTIONS_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    throw signal?.aborted
      ? new ProviderError("request aborted", false)
      : new ProviderError("could not reach provider", true);
  }
}

export async function geminiImages(http: typeof fetch, request: ImageRequest, apiKey: string): Promise<ImageResult> {
  const count = Math.max(1, Math.min(MAX_IMAGES_PER_REQUEST, Math.floor(request.count)));
  const references = (request.references ?? []).map((ref) => ({
    type: "image",
    mime_type: ref.mediaType,
    data: ref.data,
  }));
  const body = {
    model: request.model,
    input: [{ type: "text", text: request.prompt }, ...references],
    response_format: { type: "image", aspect_ratio: request.aspect, image_size: request.size ?? "1K" },
    store: false,
  };
  const made: MadeImage[] = [];
  const usage: ImageUsage = { textInputTokens: 0, imageInputTokens: 0, outputTokens: 0 };
  let model: string | undefined;
  const finished = (error?: ProviderError): ImageResult => ({
    images: made,
    ...(model ? { model } : {}),
    usage,
    ...(error ? { error } : {}),
  });

  for (let call = 0; call < count; call++) {
    try {
      const res = await post(http, body, apiKey, request.signal);
      const answer = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok || !answer) {
        const error = (answer?.error ?? {}) as GoogleError;
        if (isBlocked(error.code)) throw imageBlockedError(error.message);
        throw errorOf(res.status, error.code, error.message);
      }
      if (typeof answer.model === "string") model = answer.model;
      const first = (Array.isArray(answer.errors) ? answer.errors[0] : undefined) as GoogleError | undefined;
      if (isBlocked(first?.code)) throw imageBlockedError(first?.message);
      if (answer.status === "failed" || answer.status === "cancelled") {
        throw errorOf(undefined, first?.code ?? "api_error", first?.message);
      }
      const billed = answer.usage as Usage | undefined;
      if (billed) {
        usage.textInputTokens += billed.total_input_tokens ?? 0;
        usage.outputTokens += (billed.total_output_tokens ?? 0) + (billed.total_thought_tokens ?? 0);
      }
      const { images, text } = contentsOf(answer);
      if (images.length === 0) {
        // Words instead of a picture: the model declined the prompt.
        if (text) throw imageBlockedError(text);
        throw new ProviderError("the provider sent no picture", true);
      }
      for (const data of images.slice(0, count - made.length)) made.push(decodeImage(data));
      if (made.length >= count) break;
    } catch (error) {
      const failure =
        error instanceof ProviderError ? error : new ProviderError("could not read the provider's answer", true);
      if (made.length === 0) throw failure;
      return finished(failure);
    }
  }
  return finished();
}
