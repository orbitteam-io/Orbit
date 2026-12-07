/** The numbers and words of delivery over Postgres (ADR 0010, amended 2026-11-16). */
import type { RealtimeEvent } from "./kinds";

/**
 * How often at most a replica's missed events have its subscribers start over (close every browser socket, forget
 * every cache): each `listenResumedTopic` event says whether it is that one (`full`) or a gentler resync between two.
 * Starting over makes every app read its workspace again; a burst of marks doing it each time keeps the database
 * busy enough to miss the next NOTIFY too.
 */
export const FULL_RESYNC_MS = 60_000;

/** Whether a `listenResumedTopic` event asks to start over; one without `full` (a test's, an older publisher's) does. */
export const fullResync = (event: RealtimeEvent): boolean => event.full !== false;

/**
 * How often a replica checks that its events still go out and come back: its own heartbeat goes through the same
 * queue, NOTIFY and LISTEN as every event, and must be heard again.
 */
export const LISTEN_HEARTBEAT_MS = 15_000;

/** How long one NOTIFY statement may take before the queue goes on without it (it may still go through, late). */
export const NOTIFY_TIMEOUT_MS = 5_000;

/**
 * How long a NOTIFY statement may stay unanswered before its events count as missed. Far above `NOTIFY_TIMEOUT_MS`: a
 * NOTIFY waiting for a free pool connection on a busy server (the minutes after a restart) still goes out, and calling
 * it missed tells every replica's subscribers to read again: every browser socket closed and every app reading its
 * whole workspace again, which keeps the database busy enough for the next NOTIFY to be slow too.
 */
export const NOTIFY_LOST_MS = 60_000;

/** How long making the LISTEN again may take; past it, the next heartbeat tries again. */
export const LISTEN_TIMEOUT_MS = 10_000;

/** What breaks, and its end (`resumed`), for the server's log: `createPostgresPubSub`'s `onTrouble`. */
export type PubSubTrouble = "notify_failed" | "notify_timeout" | "queue_full" | "deaf" | "relisten_failed" | "resumed";

/** Postgres rejects NOTIFY payloads of 8000 bytes or more. */
export const MAX_NOTIFY_BYTES = 7900;

export class PayloadTooLargeError extends Error {
  constructor(bytes: number) {
    super(`pub/sub payload is ${bytes} bytes; the limit is ${MAX_NOTIFY_BYTES}. Publish ids, not documents.`);
    this.name = "PayloadTooLargeError";
  }
}

/** What `publish` writes starts with this, the topic right after it. */
const PAYLOAD_START = '{"t":"';

/**
 * A payload's topic, read without parsing it: `publish` writes `{"t":"<topic>","e":…}`, the topic first. Null for
 * anything else, or a topic JSON had to escape, which the caller parses whole.
 */
export function topicOf(payload: string): string | null {
  if (!payload.startsWith(PAYLOAD_START)) return null;
  const close = payload.indexOf('"', PAYLOAD_START.length);
  if (close === -1) return null;
  const topic = payload.slice(PAYLOAD_START.length, close);
  return topic.includes("\\") ? null : topic;
}

/** A statement that didn't settle in its time. */
export class TimedOut extends Error {
  constructor(what: string, ms: number) {
    super(`${what} took longer than ${ms} ms`);
    this.name = "TimedOut";
  }
}

/**
 * `work`'s own result, or a `TimedOut` once `ms` pass first: a statement on a connection that died without closing
 * never settles. The timer never keeps the process alive.
 */
export function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimedOut(what, ms)), ms);
    (timer as { unref?: () => void }).unref?.();
    const settle = () => clearTimeout(timer);
    work.then(
      (value) => {
        settle();
        resolve(value);
      },
      (error: unknown) => {
        settle();
        reject(error);
      },
    );
  });
}
