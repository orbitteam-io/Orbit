/**
 * Search behind one interface (ADR 0002, 0017): the core's hybrid Postgres backend, picked per organization by a
 * resolver the Cloud may replace. The pieces live in `./search/*`: the shared shapes, the message filters, the
 * fusion of rankings, and the Postgres backend.
 */
export {
  MESSAGE_HAS,
  type MessageFilter,
  type MessageHas,
  type SearchDocument,
  type SearchHit,
  type SearchIndex,
  type SearchIndexResolver,
  type SearchKind,
  type SearchQuery,
} from "./search/kinds";
export { createPostgresSearchResolver } from "./search/postgres";
