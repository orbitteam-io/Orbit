import { ProviderError } from "../types";
import {
  DEFAULT_OPENAI_EMBEDDING_MODEL,
  EMBEDDING_DIMENSIONS,
  type EmbeddingProvider,
  embeddingModelOf,
} from "./catalog";
import { inTextOrder, padded, refusedBy } from "./vectors";

/** One JSON POST, a failure to reach the server worded for it. */
async function post(
  http: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal | undefined,
  unreachable: string,
) {
  try {
    return await http(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    throw new ProviderError(`${unreachable}: ${String(error)}`, true);
  }
}

/** Voyage AI over its REST API (no SDK), switched on by the environment. */
export function createVoyageEmbeddings(
  options: { model?: string; baseURL?: string; fetch?: typeof fetch } = {},
): EmbeddingProvider {
  const model = options.model ?? "voyage-3.5";
  const http = options.fetch ?? fetch;
  const url = `${options.baseURL ?? "https://api.voyageai.com"}/v1/embeddings`;
  return {
    id: "voyage",
    model,
    async embed(texts, { apiKey, inputType, signal }) {
      const body = { input: texts, model, input_type: inputType, output_dimension: EMBEDDING_DIMENSIONS };
      const answer = await post(
        http,
        url,
        { authorization: `Bearer ${apiKey}` },
        body,
        signal,
        "could not reach Voyage",
      );
      if (!answer.ok) throw refusedBy("Voyage rejected the request", answer.status);
      const read = (await answer.json()) as { data: unknown; usage?: { total_tokens?: number } };
      const vectors = inTextOrder(read.data, texts.length).map((entry) => entry.embedding);
      return { vectors, tokens: read.usage?.total_tokens ?? 0, model };
    },
  };
}

/**
 * Texts per request: text-embeddings-inference refuses more than 32 by default, and on a CPU a shorter batch keeps
 * the queries waiting behind it inside their timeout.
 */
const BATCH = 16;

/**
 * Any server with OpenAI's embeddings API (ADR 0167): DeepInfra, OpenAI, or one of one's own (text-embeddings-
 * inference, vLLM, llama.cpp, Ollama). `url` is the API's base; requests go to `/embeddings` under it. A query starts
 * with its model's `queryPrefix`, and shorter vectors are padded with zeros.
 */
export function createOpenAIEmbeddings(options: {
  url: string;
  model?: string;
  fetch?: typeof fetch;
}): EmbeddingProvider {
  const model = options.model ?? DEFAULT_OPENAI_EMBEDDING_MODEL;
  const info = embeddingModelOf(model);
  const http = options.fetch ?? fetch;
  const url = `${options.url.replace(/\/+$/, "")}/embeddings`;
  return {
    id: "openai",
    model,
    async embed(texts, { apiKey, inputType, signal }) {
      const prefix = inputType === "query" ? (info?.queryPrefix ?? "") : "";
      const headers: Record<string, string> = apiKey ? { authorization: `Bearer ${apiKey}` } : {};
      const vectors: number[][] = [];
      let tokens = 0;
      for (let start = 0; start < texts.length; start += BATCH) {
        const input = texts.slice(start, start + BATCH).map((text) => `${prefix}${text}`);
        const body = { model, input, ...(info?.asksDimensions ? { dimensions: EMBEDDING_DIMENSIONS } : {}) };
        const answer = await post(http, url, headers, body, signal, "could not reach the embeddings server");
        if (!answer.ok) throw refusedBy("the embeddings server rejected the request", answer.status);
        const read = (await answer.json()) as {
          data?: unknown;
          usage?: { prompt_tokens?: number; total_tokens?: number };
        };
        for (const entry of inTextOrder(read.data, input.length)) vectors.push(padded(entry.embedding, model));
        tokens += read.usage?.total_tokens ?? read.usage?.prompt_tokens ?? 0;
      }
      return { vectors, tokens, model };
    },
  };
}

/** A word's FNV-1a hash (32-bit), as the fake embeddings use it. */
function wordHash(word: string): number {
  let hash = 2166136261;
  for (let i = 0; i < word.length; i++) hash = Math.imul(hash ^ word.charCodeAt(i), 16777619);
  return hash;
}

/** A text as a hashed bag of its words of three letters or more, scaled to length one. */
function bagOfWords(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []) {
    const slot = Math.abs(wordHash(word)) % EMBEDDING_DIMENSIONS;
    vector[slot] = (vector[slot] ?? 0) + 1;
  }
  const length = Math.sqrt(vector.reduce((sum, x) => sum + x * x, 0)) || 1;
  return vector.map((x) => x / length);
}

/** Embeddings for tests, with no network: texts sharing words come out close. `calls` keeps what was asked. */
export function createFakeEmbeddings(): EmbeddingProvider & { calls: string[][] } {
  const calls: string[][] = [];
  return {
    id: "fake",
    model: "fake-embed",
    calls,
    async embed(texts) {
      calls.push(texts);
      const tokens = texts.reduce((sum, text) => sum + Math.ceil(text.length / 4), 0);
      return { vectors: texts.map(bagOfWords), tokens, model: "fake-embed" };
    },
  };
}
