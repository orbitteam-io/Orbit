import type { PubSub, RealtimeEvent } from "./kinds";

/**
 * For a transaction: `pubsub` keeps what its steps publish, and `flush` sends it after the commit, each event once.
 * An app told earlier would read the rows before they exist, and one told of a rollback would read rows that never do.
 */
export function holdEvents<T extends PubSub | undefined>(target: T) {
  // Keyed by topic and event: the same event published twice goes out once, where it was first published.
  const kept = new Map<string, [topic: string, event: RealtimeEvent]>();
  let holding: PubSub | undefined;
  if (target) {
    holding = {
      publish: async (topic, event) => {
        kept.set(`${topic} ${JSON.stringify(event)}`, [topic, event]);
      },
      subscribe: (topic, handler) => target.subscribe(topic, handler),
    };
  } else {
    holding = target;
  }
  const flush = async () => {
    for (const [topic, event] of kept.values()) {
      await target?.publish(topic, event).catch(() => {});
    }
    kept.clear();
  };
  return { pubsub: holding as T, flush };
}
