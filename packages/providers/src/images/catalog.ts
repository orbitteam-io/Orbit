import {
  IMAGE_ASPECTS,
  type ImageAspect,
  type ImageModelInfo,
  type ImagePrice,
  type ImageSize,
  MAX_IMAGES_PER_REQUEST,
} from "./models";

/*
 * Image generation (ADR 0197) keeps its own catalog, apart from the chat models' `MODEL_CATALOG`, so image models
 * never reach the model pickers, the router or Automático. It is pure data and arithmetic: the apps import it
 * (`@cyryx-orbit/providers/images`) to list and price models without any SDK, and only the Model Gateway calls a
 * provider's `generateImage`.
 */

/** The day the table's prices were read from each maker's page. */
const PRICED_ON = "2026-11-17";

/** GPT Image 1 Mini takes only three fixed sizes: square, landscape and portrait. */
const THREE_ASPECTS: readonly ImageAspect[] = ["1:1", "3:2", "2:3"];

/** Dollars as nano-USD. */
const dollars = (amount: number) => Math.round(amount * 1e9);
/** Dollars per million tokens as nano-USD per token. */
const perMillionTokens = (amount: number) => Math.round(amount * 1000);

type Entry = Pick<ImageModelInfo, "provider" | "label" | "price"> &
  Partial<Pick<ImageModelInfo, "apiModel" | "aspects" | "sizes" | "perCall">>;

/** An entry with the defaults every model shares: any aspect, 1K, up to the request's limit, references taken. */
function entry(id: string, model: Entry): ImageModelInfo {
  return {
    provider: model.provider,
    label: model.label,
    apiModel: model.apiModel ?? id,
    aspects: model.aspects ?? IMAGE_ASPECTS,
    sizes: model.sizes ?? ["1K"],
    maxCount: MAX_IMAGES_PER_REQUEST,
    perCall: model.perCall ?? MAX_IMAGES_PER_REQUEST,
    refs: true,
    price: model.price,
    pricedAt: PRICED_ON,
  };
}

/** Gemini: one picture a call, priced per picture by size. */
function gemini(id: string, label: string, bySize: Partial<Record<ImageSize, number>>): [string, ImageModelInfo] {
  const sizes = (["1K", "2K"] as const).filter((size) => bySize[size] !== undefined);
  return [id, entry(id, { provider: "gemini", label, sizes, perCall: 1, price: { per: "image", bySize } })];
}

/** OpenAI's GPT Image: priced per token, with 8,000 output tokens as a picture's worst case. */
function gptImage(
  id: string,
  label: string,
  usdPerMillion: { text: number; image: number; out: number },
  aspects?: readonly ImageAspect[],
): [string, ImageModelInfo] {
  const price: ImagePrice = {
    per: "token",
    textInput: perMillionTokens(usdPerMillion.text),
    imageInput: perMillionTokens(usdPerMillion.image),
    output: perMillionTokens(usdPerMillion.out),
    worstOutputTokens: 8000,
  };
  return [id, entry(id, { provider: "openai", label, price, ...(aspects ? { aspects } : {}) })];
}

/** Through OpenRouter, which reports each call's cost: `typical` and `worst` only stand in for it. */
function viaOpenRouter(apiModel: string, label: string, typical: number, worst: number): [string, ImageModelInfo] {
  const id = `openrouter:${apiModel}`;
  const price: ImagePrice = { per: "reported", typical: dollars(typical), worst: dollars(worst) };
  return [id, entry(id, { provider: "openrouter", label: `${label} (OpenRouter)`, apiModel, price })];
}

/**
 * Image models by id, the default first: a workspace's default is the first one it has a key for (ADR 0197). Update
 * the prices when the makers change them; usage rows keep the cost of their own time.
 */
export const IMAGE_CATALOG: Record<string, ImageModelInfo> = Object.fromEntries([
  gemini("gemini-nano-banana-2.1", "Nano Banana 2.1", { "1K": dollars(0.0336), "2K": dollars(0.0504) }),
  gemini("gemini-3.1-flash-image", "Nano Banana 2", { "1K": dollars(0.067), "2K": dollars(0.101) }),
  gemini("gemini-3-pro-image", "Nano Banana Pro", { "1K": dollars(0.134), "2K": dollars(0.134) }),
  gemini("gemini-3.1-flash-lite-image", "Nano Banana 2 Lite", { "1K": dollars(0.0336) }),
  gptImage("gpt-image-2", "GPT Image 2", { text: 5, image: 8, out: 30 }),
  gptImage("gpt-image-1-mini", "GPT Image 1 Mini", { text: 2, image: 2.5, out: 8 }, THREE_ASPECTS),
  gptImage("gpt-image-2.5-flare", "GPT Image 2.5 Flare", { text: 5, image: 8, out: 30 }),
  viaOpenRouter("google/gemini-2.5-flash-image", "Gemini 2.5 Flash Image", 0.039, 0.06),
  viaOpenRouter("openai/gpt-image-2", "GPT Image 2", 0.06, 0.3),
  viaOpenRouter("bytedance-seed/seedream-4.5", "Seedream 4.5", 0.04, 0.08),
]);

/** The catalog's ids, in the order a workspace's default is picked. */
export const IMAGE_MODEL_IDS = Object.keys(IMAGE_CATALOG);

/** A workspace endpoint's image model (ADR 0146): `custom:<credentialId>:<model>`. */
const ENDPOINT_MODEL = /^custom:([0-9a-f-]{36}):(.+)$/;

/**
 * Whether an endpoint's model id names an image model. Endpoints don't say what a model makes but the ids do (a
 * diffusion model, an image API's model), and only those are offered for pictures.
 */
export const looksLikeImageModel = (model: string) =>
  /image|dall-?e|flux|stable-?diffusion|sd-?xl|sd3|seedream|imagen|kandinsky|playground|hidream|qwen-image/i.test(
    model,
  );

/**
 * A catalog model, or a workspace endpoint's (`custom:` ids: free unless its admin priced its tokens, which the
 * gateway reads); nothing for any other id.
 */
export function imageModelInfo(model: string): ImageModelInfo | undefined {
  if (Object.hasOwn(IMAGE_CATALOG, model)) return IMAGE_CATALOG[model];
  const name = ENDPOINT_MODEL.exec(model)?.[2];
  if (!name) return undefined;
  return entry(name, { provider: "custom", label: name, price: { per: "free" } });
}

export const isImageModel = (model: string) => imageModelInfo(model) !== undefined;
