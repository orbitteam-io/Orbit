import type { EventHandler, RealtimeEvent, Unsubscribe } from "./kinds";

/** Who listens to what in this process. */
export class Subscribers {
  private readonly byTopic = new Map<string, Set<EventHandler>>();

  /** Adds a handler; what it returns takes it away, and the topic with its last handler. */
  add(topic: string, handler: EventHandler): Unsubscribe {
    let handlers = this.byTopic.get(topic);
    if (handlers === undefined) {
      handlers = new Set();
      this.byTopic.set(topic, handlers);
    }
    handlers.add(handler);
    const own = handlers;
    return () => {
      own.delete(handler);
      if (own.size === 0) this.byTopic.delete(topic);
    };
  }

  /** Whether anyone here listens to `topic`. */
  has(topic: string): boolean {
    return this.byTopic.has(topic);
  }

  /** Hands `event` to every handler of `topic`; one that throws stops none of the others. */
  deliver(topic: string, event: RealtimeEvent): void {
    const handlers = this.byTopic.get(topic);
    if (handlers === undefined) return;
    for (const handler of handlers) {
      try {
        handler(event);
      } catch {
        // A broken subscriber is its own problem.
      }
    }
  }
}
