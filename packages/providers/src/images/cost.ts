import { imageModelInfo } from "./catalog";
import type { EndpointTokenPrices, ImageModelInfo, ImagePrice, ImageRequest, ImageResult, ImageSize } from "./models";

/** A prompt's tokens at most, for a reservation: about two characters a token, on the safe side. */
const promptTokensAtMost = (prompt: string) => Math.ceil(prompt.length / 2) + 64;
/** The most one reference picture may count for as input (a large one at high fidelity). */
const REFERENCE_TOKENS_AT_MOST = 6500;
/** Output tokens of a typical picture (1024×1024, medium), for prices shown before any call. */
const TYPICAL_OUTPUT_TOKENS = 1300;
/** A workspace endpoint's picture at its worst, in output tokens. */
const ENDPOINT_WORST_OUTPUT_TOKENS = 8000;

/** A known model's entry, or the error every pricing function throws for an unknown id. */
function infoOf(model: string): ImageModelInfo {
  const info = imageModelInfo(model);
  if (!info) throw new Error(`Image model ${model} is not in the catalog`);
  return info;
}

/** A picture's price at a size; a size the table doesn't list costs what its dearest listed one does. */
function pictureAt(price: Extract<ImagePrice, { per: "image" }>, size: ImageSize = "1K"): number {
  return price.bySize[size] ?? Math.max(0, ...Object.values(price.bySize));
}

/**
 * The most a request may cost, reserved against the budget before the call: every picture at its worst, and the
 * prompt and references at the most they count for. `endpoint` holds a `custom:` model's admin prices.
 */
export function maxImageCostNanoUsd(
  model: string,
  request: Pick<ImageRequest, "count" | "size" | "prompt" | "references">,
  endpoint?: EndpointTokenPrices,
): number {
  const info = infoOf(model);
  const pictures = Math.max(1, Math.floor(request.count));
  const references = request.references?.length ?? 0;
  const promptTokens = promptTokensAtMost(request.prompt);
  const referenceTokens = references * REFERENCE_TOKENS_AT_MOST;
  const price = info.price;
  if (price.per === "image") return pictures * pictureAt(price, request.size);
  if (price.per === "reported") return pictures * price.worst;
  if (price.per === "token") {
    // Every call of `perCall` pictures sends the prompt and the references again.
    const calls = Math.ceil(pictures / Math.max(1, info.perCall));
    const perCallInput = promptTokens * price.textInput + referenceTokens * price.imageInput;
    return calls * perCallInput + pictures * price.worstOutputTokens * price.output;
  }
  if (!endpoint) return 0;
  return (
    promptTokens * endpoint.input +
    referenceTokens * endpoint.input +
    pictures * ENDPOINT_WORST_OUTPUT_TOKENS * endpoint.output
  );
}

/**
 * What a request cost, settled after the call: the cost the provider reported, else the catalog's price of the
 * pictures made (by tokens when they were reported, else each picture at its worst, so no call is free).
 */
export function imageCostNanoUsd(
  model: string,
  request: Pick<ImageRequest, "size">,
  result: Pick<ImageResult, "images" | "usage" | "costNanoUsd">,
  endpoint?: EndpointTokenPrices,
): number {
  const price = infoOf(model).price;
  const reported = result.costNanoUsd;
  if (price.per !== "free" && typeof reported === "number" && Number.isFinite(reported)) {
    return Math.max(0, Math.round(reported));
  }
  const pictures = result.images.length;
  const usage = result.usage;
  if (price.per === "image") return pictures * pictureAt(price, request.size);
  if (price.per === "reported") return pictures * price.typical;
  if (price.per === "token") {
    if (!usage) return pictures * price.worstOutputTokens * price.output;
    return (
      usage.textInputTokens * price.textInput +
      usage.imageInputTokens * price.imageInput +
      usage.outputTokens * price.output
    );
  }
  if (!endpoint || !usage) return 0;
  return (usage.textInputTokens + usage.imageInputTokens) * endpoint.input + usage.outputTokens * endpoint.output;
}

/** A typical picture's price in nano-USD, shown to people with usage rights; null when it costs nothing known. */
export function typicalImageCostNanoUsd(model: string): number | null {
  const price = imageModelInfo(model)?.price;
  if (!price || price.per === "free") return null;
  if (price.per === "image") return pictureAt(price, "1K");
  if (price.per === "reported") return price.typical;
  return 200 * price.textInput + TYPICAL_OUTPUT_TOKENS * price.output;
}
