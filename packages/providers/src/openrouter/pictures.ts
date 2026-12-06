import {
  decodeImage,
  type ImageRequest,
  type ImageResult,
  imageBlockedError,
  MAX_IMAGES_PER_REQUEST,
  type MadeImage,
} from "../images";
import { ProviderError, shortSaid } from "../types";
import { ATTRIBUTION, OPENROUTER_API, objectOf, type Raw } from "./address";
import { statusError } from "./errors";
import { type ChatUsage, costOf } from "./reply";

/** A prompt OpenRouter or the model's maker refused: its moderation, or the maker's safety words. */
const REFUSED = /moderation|flagged|content policy|safety|prohibited|blocked/i;

/** The JSON of one `POST /images`, for the pictures still wanted. */
function picturesBody(request: ImageRequest, n: number): string {
  const references = request.references ?? [];
  return JSON.stringify({
    model: request.model,
    prompt: request.prompt,
    n,
    aspect_ratio: request.aspect,
    resolution: request.size ?? "1K",
    ...(references.length > 0
      ? {
          input_references: references.map((ref) => ({
            type: "image_url",
            image_url: { url: `data:${ref.mediaType};base64,${ref.data}` },
          })),
        }
      : {}),
  });
}

/** An answer that is an error, in the words every adapter uses: a refused prompt as `imageBlockedError`. */
function answerError(answer: Response, body: Raw | null): ProviderError {
  const error = objectOf(body?.error);
  const said = typeof error?.message === "string" ? shortSaid(error.message) : "";
  // An error inside a 200 carries its status as its code.
  const status = answer.ok ? Number(error?.code) || undefined : answer.status;
  if ((status === 400 || status === 403) && REFUSED.test(said)) return imageBlockedError(said);
  return statusError(status, said);
}

/**
 * Pictures over OpenRouter's Images API (ADR 0197): `POST /api/v1/images` with the aspect, the size (1K unless asked),
 * the number still wanted and the references as data URLs, answered in base64 with what it charged (`usage.cost`,
 * the upstream's too on the person's own provider key). It calls again when a model makes fewer than asked. A
 * refused prompt is `imageBlockedError`; a failure after some pictures arrived returns them, with the failure in
 * `error`.
 */
export async function openRouterImages(
  http: typeof fetch,
  request: ImageRequest,
  apiKey: string,
): Promise<ImageResult> {
  const wanted = Math.max(1, Math.min(MAX_IMAGES_PER_REQUEST, Math.floor(request.count)));
  const images: MadeImage[] = [];
  let cost: number | undefined;
  let model: string | undefined;
  const result = (error?: ProviderError): ImageResult => ({
    images,
    ...(model ? { model } : {}),
    ...(cost !== undefined ? { costNanoUsd: cost } : {}),
    ...(error ? { error } : {}),
  });

  const post = async (): Promise<Response> => {
    try {
      return await http(`${OPENROUTER_API}/images`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}`, ...ATTRIBUTION },
        body: picturesBody(request, wanted - images.length),
        signal: request.signal,
      });
    } catch {
      if (request.signal?.aborted) throw new ProviderError("request aborted", false);
      throw new ProviderError("could not reach provider", true);
    }
  };

  const once = async () => {
    const answer = await post();
    const body = (await answer.json().catch(() => null)) as Raw | null;
    if (!answer.ok || !body || objectOf(body.error)) throw answerError(answer, body);
    if (typeof body.model === "string") model = body.model;
    const spent = objectOf(body.usage) ? costOf(body.usage as ChatUsage) : undefined;
    if (spent !== undefined) cost = (cost ?? 0) + spent;
    const before = images.length;
    for (const item of Array.isArray(body.data) ? body.data : []) {
      const data = objectOf(item)?.b64_json;
      if (typeof data === "string" && data && images.length < wanted) images.push(decodeImage(data));
    }
    if (images.length === before) throw new ProviderError("the provider sent no picture", true);
  };

  // One call per picture at most, so a model that keeps making fewer still ends.
  for (let calls = 0; calls < wanted && images.length < wanted; calls++) {
    try {
      await once();
    } catch (error) {
      const failure =
        error instanceof ProviderError ? error : new ProviderError("could not read the provider's answer", true);
      if (images.length === 0) throw failure;
      return result(failure);
    }
  }
  return result();
}
