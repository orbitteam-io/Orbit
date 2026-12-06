import type OpenAI from "openai";
import { toFile } from "openai";
import type { ImagesResponse } from "openai/resources/images";
import {
  decodeImage,
  type ImageRequest,
  type ImageResult,
  type ImageUsage,
  imagePixels,
  imageTypeOf,
  MAX_IMAGES_PER_REQUEST,
  type MadeImage,
} from "../images";
import { ProviderError } from "../types";
import { imageError } from "./errors";

/** Where a reference picture's file name gets its extension. */
const EXTENSIONS: Record<string, string> = { "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
const extensionOf = (mediaType: string) => (Object.hasOwn(EXTENSIONS, mediaType) ? EXTENSIONS[mediaType] : "png");

/** GPT Image's first models (and DALL·E) take only their three sizes; newer ones any `WIDTHxHEIGHT` in steps of 16. */
const onlyThreeSizes = (model: string) => model.startsWith("gpt-image-1") || model.startsWith("dall-e");

type Options = { compatible?: boolean; fetchUrl?: (url: string) => Promise<Uint8Array> };

/** The pictures still wanted, clamped to what one request may ask. */
const wantedOf = (count: number) => Math.max(1, Math.min(MAX_IMAGES_PER_REQUEST, Math.floor(count)));

/**
 * Pictures over OpenAI's Images API, and over any server that speaks it (ADR 0197; a workspace's own endpoint, ADR
 * 0146). With references it edits from them (`images.edit`), else it generates; it asks for all the pictures still
 * wanted in each call and calls again when a server sends fewer. GPT Image answers in base64 with token usage and is
 * asked for medium quality WebP. Another server (`compatible`) is asked for base64 and gets one reference, the most
 * every such server takes; a picture it answers with by address is fetched through `fetchUrl`. A refused prompt is
 * `imageBlockedError`; a failure after some pictures arrived returns them, with the failure in `error`.
 */
export async function openAIImages(client: OpenAI, request: ImageRequest, options: Options = {}): Promise<ImageResult> {
  const wanted = wantedOf(request.count);
  const size = imagePixels(request.aspect, request.size ?? "1K", onlyThreeSizes(request.model));
  const references = request.references ?? [];
  const sent = options.compatible ? references.slice(0, 1) : references;
  const format = options.compatible
    ? { response_format: "b64_json" as const }
    : { quality: "medium" as const, output_format: "webp" as const, output_compression: 90 };
  const images: MadeImage[] = [];
  const usage: ImageUsage = { textInputTokens: 0, imageInputTokens: 0, outputTokens: 0 };
  let counted = false;
  const result = (error?: ProviderError): ImageResult => ({
    images,
    ...(counted ? { usage } : {}),
    ...(error ? { error } : {}),
  });

  const ask = async (n: number): Promise<ImagesResponse> => {
    const body = { model: request.model, prompt: request.prompt, n, size, ...format };
    if (sent.length === 0) return client.images.generate(body, { signal: request.signal }) as Promise<ImagesResponse>;
    const files = await Promise.all(
      sent.map((ref, i) =>
        toFile(Buffer.from(ref.data, "base64"), `reference-${i + 1}.${extensionOf(ref.mediaType)}`, {
          type: ref.mediaType,
        }),
      ),
    );
    return client.images.edit({ ...body, image: files }, { signal: request.signal });
  };

  const count = (answer: ImagesResponse) => {
    const reported = answer.usage;
    if (!reported) return;
    counted = true;
    const pictureTokens = reported.input_tokens_details?.image_tokens ?? 0;
    usage.imageInputTokens += pictureTokens;
    usage.textInputTokens +=
      reported.input_tokens_details?.text_tokens ?? Math.max(0, reported.input_tokens - pictureTokens);
    usage.outputTokens += reported.output_tokens;
  };

  const take = async (answer: ImagesResponse) => {
    const before = images.length;
    for (const item of answer.data ?? []) {
      if (images.length >= wanted) break;
      if (typeof item.b64_json === "string" && item.b64_json) {
        images.push(decodeImage(item.b64_json));
      } else if (typeof item.url === "string" && item.url && options.fetchUrl) {
        const bytes = await options.fetchUrl(item.url);
        const mediaType = imageTypeOf(bytes);
        if (!mediaType) throw new ProviderError("could not read the provider's picture", true);
        images.push({ mediaType, bytes });
      }
    }
    if (images.length === before) throw new ProviderError("the provider sent no picture", true);
  };

  // One call per picture at most: a server that keeps sending fewer still ends.
  for (let calls = 0; calls < wanted && images.length < wanted; calls++) {
    try {
      const answer = await ask(wanted - images.length);
      count(answer);
      await take(answer);
    } catch (error) {
      const failure = request.signal?.aborted ? new ProviderError("request aborted", false) : imageError(error);
      if (images.length === 0) throw failure;
      return result(failure);
    }
  }
  return result();
}
