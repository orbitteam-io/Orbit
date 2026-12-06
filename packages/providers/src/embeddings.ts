/** Text embeddings (ADR 0017, ADR 0167): the models and their prices, and the services that make vectors. */
export {
  DEFAULT_OPENAI_EMBEDDING_MODEL,
  EMBEDDING_CATALOG,
  EMBEDDING_DIMENSIONS,
  type EmbeddingModel,
  type EmbeddingProvider,
  type EmbeddingResult,
  embeddingCostNanoUsd,
} from "./embeddings/catalog";
export { createFakeEmbeddings, createOpenAIEmbeddings, createVoyageEmbeddings } from "./embeddings/services";
