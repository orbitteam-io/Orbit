import type { Endpoint, ProviderError } from "../types";

/** The shapes a picture can take, width to height. */
export type ImageAspect = "1:1" | "3:2" | "2:3" | "4:3" | "3:4" | "16:9" | "9:16";
export const IMAGE_ASPECTS: readonly ImageAspect[] = ["1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16"];
export const isImageAspect = (value: unknown): value is ImageAspect => IMAGE_ASPECTS.includes(value as ImageAspect);

/** How large: about a thousand, or about two thousand, pixels on the long side. */
export type ImageSize = "1K" | "2K";
export const IMAGE_SIZES: readonly ImageSize[] = ["1K", "2K"];

/** Limits of one request (ADR 0197): pictures made, pictures to start from, characters of prompt. */
export const MAX_IMAGES_PER_REQUEST = 4;
export const MAX_IMAGE_REFERENCES = 4;
export const MAX_IMAGE_PROMPT_CHARS = 4000;

/** Who makes an image model: the providers of `PROVIDERS` with an image API. */
export type ImageProviderId = "gemini" | "openai" | "openrouter" | "custom";

/**
 * How a model is billed, in nano-USD (1e-9 USD), the way its maker bills it:
 * - `image`: per picture, by its size;
 * - `token`: per token of text in, pictures in and out (OpenAI's GPT Image), from the response's usage, with
 *   `worstOutputTokens` as a picture's worst case;
 * - `reported`: the provider says what each call cost (OpenRouter's `usage.cost`); `typical` prices a call that says
 *   nothing and `worst` is what the budget reserves;
 * - `free`: nothing (a workspace's own endpoint, unless its admin priced its tokens).
 */
export type ImagePrice =
  | { per: "image"; bySize: Partial<Record<ImageSize, number>> }
  | { per: "token"; textInput: number; imageInput: number; output: number; worstOutputTokens: number }
  | { per: "reported"; typical: number; worst: number }
  | { per: "free" };

export interface ImageModelInfo {
  provider: ImageProviderId;
  /** The name in the canvas's model menu. */
  label: string;
  /** The id the provider's API takes. */
  apiModel: string;
  aspects: readonly ImageAspect[];
  sizes: readonly ImageSize[];
  /** Pictures one request may ask for. */
  maxCount: number;
  /** Pictures one API call returns; more come from calling again. */
  perCall: number;
  /** It can start from pictures (variations, edits). */
  refs: boolean;
  price: ImagePrice;
  /** When its price was read from the maker's page: each call is priced as of its own time. */
  pricedAt: string;
}

/** A picture to start from, in base64. */
export interface ImageReference {
  mediaType: string;
  data: string;
}

export interface ImageRequest {
  /** An `IMAGE_CATALOG` id or a workspace endpoint's `custom:` id (the gateway sends the provider's own). */
  model: string;
  prompt: string;
  count: number;
  aspect: ImageAspect;
  size?: ImageSize;
  references?: ImageReference[];
  signal?: AbortSignal;
}

/** The tokens a call used, where its provider reports them (OpenAI's GPT Image, Gemini). */
export interface ImageUsage {
  textInputTokens: number;
  imageInputTokens: number;
  outputTokens: number;
}

export interface MadeImage {
  mediaType: string;
  bytes: Uint8Array;
}

export interface ImageResult {
  /** The pictures made, in order; fewer than asked when `error` says why the rest weren't. */
  images: MadeImage[];
  /** The model that answered, when the provider says. */
  model?: string;
  usage?: ImageUsage;
  /** What the provider says the calls cost; without it, the catalog prices them. */
  costNanoUsd?: number;
  /** Some pictures were made before a call failed: what was made is still billed. */
  error?: ProviderError;
}

/** What each image call carries besides the request: the key, its account, a workspace's own endpoint. */
export interface ImageCallOptions {
  apiKey: string;
  workspaceId?: string;
  organization?: string;
  project?: string;
  endpoint?: Endpoint;
}

/** Token prices a workspace endpoint's admin set for its model, in nano-USD per token. */
export interface EndpointTokenPrices {
  input: number;
  output: number;
}
