/*
 * Text embeddings for hybrid search (ADR 0017), provider-neutral. Only the Model Gateway calls them
 * (`gateway.embed`), which records their usage with kind `embedding`.
 */

/** Numbers in every stored vector: the database column has exactly this many. */
export const EMBEDDING_DIMENSIONS = 1024;

export interface EmbeddingResult {
  vectors: number[][];
  /** Tokens the provider billed. */
  tokens: number;
  model: string;
}

export interface EmbeddingProvider {
  readonly id: string;
  readonly model: string;
  embed(
    texts: string[],
    options: { apiKey: string; inputType: "document" | "query"; signal?: AbortSignal },
  ): Promise<EmbeddingResult>;
}

export interface EmbeddingModel {
  provider: string;
  /** Nano-USD per token (USD per million × 1000); 0 for a model run only on servers of one's own. */
  pricePerToken: number;
  /** Numbers per vector as called; a shorter vector is padded with zeros up to `EMBEDDING_DIMENSIONS`. */
  dimensions: number;
  /** Written before a query's text, never a document's: an instruction-tuned model's query prompt. */
  queryPrefix?: string;
  /** Natively larger (Matryoshka): the request asks for `EMBEDDING_DIMENSIONS`. */
  asksDimensions?: boolean;
}

/** Qwen3-Embedding's query prompt, as its `config_sentence_transformers.json` gives it; documents get none. */
const QWEN3_QUERY = "Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery:";

/** USD per million tokens as nano-USD per token. */
const perMillion = (usd: number) => Math.round(usd * 1000);

/** A model of the OpenAI-style API at 1024 numbers, with what else it needs. */
const openaiStyle = (usdPerMillion: number, extra: Partial<EmbeddingModel> = {}): EmbeddingModel => ({
  provider: "openai",
  pricePerToken: perMillion(usdPerMillion),
  dimensions: EMBEDDING_DIMENSIONS,
  ...extra,
});

/**
 * Embedding models by id, at list prices (check them before billing customers): Voyage's of 2026-10 (voyage-3.5
 * $0.06/MTok, -lite $0.02/MTok), OpenAI's (text-embedding-3-small $0.02/MTok, -large $0.13/MTok) and DeepInfra's of
 * 2026-11 ($0.01/MTok for the Qwen3 and bge-m3 models, recorded too when one runs on a server of one's own). Granite
 * isn't hosted there, so it is free.
 */
export const EMBEDDING_CATALOG: Record<string, EmbeddingModel> = {
  "voyage-3.5": { provider: "voyage", pricePerToken: perMillion(0.06), dimensions: EMBEDDING_DIMENSIONS },
  "voyage-3.5-lite": { provider: "voyage", pricePerToken: perMillion(0.02), dimensions: EMBEDDING_DIMENSIONS },
  "text-embedding-3-small": openaiStyle(0.02, { asksDimensions: true }),
  "text-embedding-3-large": openaiStyle(0.13, { asksDimensions: true }),
  "Qwen/Qwen3-Embedding-0.6B": openaiStyle(0.01, { queryPrefix: QWEN3_QUERY }),
  "Qwen/Qwen3-Embedding-8B": openaiStyle(0.01, { queryPrefix: QWEN3_QUERY, asksDimensions: true }),
  "BAAI/bge-m3": openaiStyle(0.01),
  "ibm-granite/granite-embedding-311m-multilingual-r2": openaiStyle(0, { dimensions: 768 }),
  "fake-embed": { provider: "fake", pricePerToken: 0, dimensions: EMBEDDING_DIMENSIONS },
};

/** The model `EMBEDDINGS_PROVIDER=openai` uses when `EMBEDDING_MODEL` is unset. */
export const DEFAULT_OPENAI_EMBEDDING_MODEL = "Qwen/Qwen3-Embedding-0.6B";

/** A model of the catalog, by its own id only. */
export const embeddingModelOf = (model: string) =>
  Object.hasOwn(EMBEDDING_CATALOG, model) ? EMBEDDING_CATALOG[model] : undefined;

/** What `tokens` cost on `model`, in nano-USD; nothing for a model the catalog doesn't know. */
export const embeddingCostNanoUsd = (model: string, tokens: number) =>
  (embeddingModelOf(model)?.pricePerToken ?? 0) * tokens;
