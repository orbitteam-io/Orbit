/**
 * Real-time fan-out between server instances (docs/adr/0010-realtime.md).
 * Core: in-memory (one process) or Postgres LISTEN/NOTIFY (several replicas).
 * Cloud may register Redis pub/sub. Postgres stays the source of truth: only
 * already-committed facts and ephemeral stream deltas travel here.
 *
 * The pieces live in `./pubsub/*`: the shared shapes, the topics, who listens in a process, the in-memory and the
 * Postgres fan-outs with their limits, holding events for a transaction, and the postgres.js adapter.
 */
export { holdEvents } from "./pubsub/hold";
export type { PgNotifier, PubSub, RealtimeEvent, Unsubscribe } from "./pubsub/kinds";
export {
  FULL_RESYNC_MS,
  fullResync,
  LISTEN_HEARTBEAT_MS,
  LISTEN_TIMEOUT_MS,
  MAX_NOTIFY_BYTES,
  NOTIFY_LOST_MS,
  NOTIFY_TIMEOUT_MS,
  PayloadTooLargeError,
  type PubSubTrouble,
  topicOf,
} from "./pubsub/limits";
export { createMemoryPubSub } from "./pubsub/memory";
export { createPostgresPubSub } from "./pubsub/postgres";
export { postgresJsNotifier } from "./pubsub/postgres-js";
export {
  brainTopic,
  channelTopic,
  chatActivityTopic,
  listenResumedTopic,
  livePresenceTopic,
  liveTopic,
  machineRpcReplyTopic,
  machineRpcTopic,
  orgTopic,
  typingTopic,
  uploadTopic,
  userTopic,
} from "./pubsub/topics";
