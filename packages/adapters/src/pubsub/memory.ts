import type { PubSub } from "./kinds";
import { Subscribers } from "./subscribers";

/** Single-process pub/sub. Default for tests and single-instance self-host. */
export function createMemoryPubSub(): PubSub {
  const subscribers = new Subscribers();
  return {
    async publish(topic, event) {
      // A copy, as an event that went through the database would be: no subscriber shares the publisher's object.
      const copy = structuredClone(event);
      subscribers.deliver(topic, copy);
    },
    subscribe: (topic, handler) => subscribers.add(topic, handler),
  };
}
