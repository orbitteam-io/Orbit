/** What every pub/sub shares (ADR 0010): the events, the publisher's face and the database's LISTEN/NOTIFY. */

export interface RealtimeEvent {
  type: string;
  [key: string]: unknown;
}

export type Unsubscribe = () => void;

export type EventHandler = (event: RealtimeEvent) => void;

export interface PubSub {
  publish(topic: string, event: RealtimeEvent): Promise<void>;
  /** Handlers run for events published by any instance, including this one. */
  subscribe(topic: string, handler: EventHandler): Unsubscribe;
  close?(): Promise<void>;
}

/** Minimal LISTEN/NOTIFY surface, implemented by postgres.js (prod) and PGlite (tests). */
export interface PgNotifier {
  /** `onListen`: each time the LISTEN is in place (postgres.js: at first, and whenever its connection came back). */
  listen(channel: string, onPayload: (payload: string) => void, onListen?: () => void): Promise<() => Promise<void>>;
  notify(channel: string, payload: string): Promise<void>;
  /** Several notifications in one statement (one round trip), in order. Optional. */
  notifyMany?(channel: string, payloads: string[]): Promise<void>;
  /**
   * Drops the LISTEN's connection without waiting on it, its subscriptions with it: the next `listen` opens a new one.
   * Optional; without it, a LISTEN made again leaves the old one to its driver.
   */
  restart?(): Promise<void>;
  /** Releases what `listen` opened, at shutdown. Optional. */
  close?(): Promise<void>;
}
