import type { PgNotifier, PubSub, RealtimeEvent } from "./kinds";
import {
  FULL_RESYNC_MS,
  LISTEN_HEARTBEAT_MS,
  LISTEN_TIMEOUT_MS,
  MAX_NOTIFY_BYTES,
  NOTIFY_LOST_MS,
  NOTIFY_TIMEOUT_MS,
  PayloadTooLargeError,
  type PubSubTrouble,
  TimedOut,
  topicOf,
  within,
} from "./limits";
import { Subscribers } from "./subscribers";
import { listenResumedTopic } from "./topics";

/** The one NOTIFY channel every replica shares; the topic travels inside the payload. */
const CHANNEL = "orbit_events";
/** A replica's own heartbeat, heard back on its LISTEN. Never delivered to subscribers. */
const HEARTBEAT = "pubsub.heartbeat";
/** Some events never went out (a NOTIFY failed or timed out): every replica that hears it tells its subscribers. */
const MISSED = "pubsub.missed";
/** The most payloads one NOTIFY statement carries. */
const BATCH_MAX = 200;
/** Payloads waiting while NOTIFY fails: past this the oldest are dropped, counted as missed. */
const QUEUE_MAX = 10_000;

export interface PostgresPubSubOptions {
  heartbeatMs?: number;
  notifyTimeoutMs?: number;
  notifyLostMs?: number;
  listenTimeoutMs?: number;
  fullResyncMs?: number;
  onTrouble?: (kind: PubSubTrouble, detail: Record<string, unknown>) => void;
}

/** How the heartbeat stands: the last number queued, the last that went out (and when), the last heard back. */
interface Heartbeat {
  counter: number;
  queued: number | null;
  sent: number;
  sentAt: number;
  heard: number;
}

/** Since when delivery is broken, and what failed meanwhile: said once in the log when it starts, once when it ends. */
class Outage {
  private since: number | null = null;
  failedStatements = 0;
  failedRelistens = 0;

  constructor(private readonly onTrouble: PostgresPubSubOptions["onTrouble"]) {}

  /** Tells the log, never letting a logger that throws stop delivery. */
  tell(kind: PubSubTrouble, detail: Record<string, unknown> = {}): void {
    try {
      this.onTrouble?.(kind, detail);
    } catch {
      // The log is not worth an event.
    }
  }

  /** The first sign of a break is told; the rest only counted until it ends. */
  begin(kind: PubSubTrouble, detail: Record<string, unknown> = {}): void {
    if (this.since !== null) return;
    this.since = Date.now();
    this.tell(kind, detail);
  }

  /** Delivery works again: what the break cost is told, and the counts start over. */
  end(): void {
    if (this.since !== null) {
      const brokenMs = Date.now() - this.since;
      this.tell("resumed", {
        brokenMs,
        failedStatements: this.failedStatements,
        failedRelistens: this.failedRelistens,
      });
    }
    this.since = null;
    this.failedStatements = 0;
    this.failedRelistens = 0;
  }
}

/**
 * Pub/sub over Postgres LISTEN/NOTIFY: one NOTIFY channel, topic inside the
 * payload. Works across replicas with no extra infrastructure. Payloads must
 * stay small (ids and short deltas), see `MAX_NOTIFY_BYTES`.
 *
 * Delivery never stops in silence (ADR 0010, amended 2026-11-16). One NOTIFY that is slow or hangs (a connection that
 * died without closing) gets `notifyTimeoutMs` and holds nothing behind it. Its events count as missed only once it
 * fails or stays unanswered for `notifyLostMs`; then, once NOTIFY works again, a mark tells every replica, whose
 * subscribers learn events were missed (`listenResumedTopic`). The replica's heartbeat goes through the
 * same queue, NOTIFY and LISTEN as every event: one that went out and isn't heard back within an interval means a deaf
 * LISTEN, made again on a new connection (`PgNotifier.restart`) without ever waiting on the old one. `onTrouble` says
 * when delivery breaks and when it is back, for the logs.
 */
export async function createPostgresPubSub(notifier: PgNotifier, options: PostgresPubSubOptions = {}): Promise<PubSub> {
  const {
    heartbeatMs = LISTEN_HEARTBEAT_MS,
    notifyTimeoutMs = NOTIFY_TIMEOUT_MS,
    notifyLostMs = NOTIFY_LOST_MS,
    listenTimeoutMs = LISTEN_TIMEOUT_MS,
    fullResyncMs = FULL_RESYNC_MS,
  } = options;

  const subscribers = new Subscribers();
  const outage = new Outage(options.onTrouble);
  /** This process, in its heartbeats: another replica's heartbeat proves nothing about this one's queue or LISTEN. */
  const replica = crypto.randomUUID();
  const heartbeat: Heartbeat = { counter: 0, queued: null, sent: 0, sentAt: 0, heard: 0 };

  let listening = false;
  /** This replica's LISTEN missed events: the next payload heard proves it back, and the subscribers hear so then. */
  let deafSpell = false;
  let lastFullResyncAt = Number.NEGATIVE_INFINITY;
  // Only the newest LISTEN made here delivers: postgres.js makes an older one again with its connection, and two
  // would deliver every event twice.
  let currentListen = 0;

  /** Events were missed and delivery is back: the subscribers hear it, starting over at most once a `fullResyncMs`. */
  function backInTouch() {
    deafSpell = false;
    outage.end();
    const full = Date.now() - lastFullResyncAt >= fullResyncMs;
    if (full) lastFullResyncAt = Date.now();
    subscribers.deliver(listenResumedTopic, { type: "pubsub.resumed", full });
  }

  /** One payload heard on the LISTEN. */
  function heard(payload: string) {
    // Every replica hears every event: one whose topic nobody here listens to isn't parsed at all.
    const peeked = topicOf(payload);
    const ours = peeked === null || subscribers.has(peeked) || peeked === HEARTBEAT || peeked === MISSED;
    if (!ours) {
      if (deafSpell) backInTouch();
      return;
    }
    let topic = "";
    try {
      const parsed = JSON.parse(payload) as { t: string; e: RealtimeEvent };
      topic = parsed.t;
      if (topic === HEARTBEAT) {
        const beat = parsed.e;
        if (beat.replica === replica && typeof beat.n === "number") heartbeat.heard = Math.max(heartbeat.heard, beat.n);
      } else if (topic !== MISSED) {
        subscribers.deliver(topic, parsed.e);
      }
    } catch {
      // Other software on the same channel may say anything.
    }
    if (deafSpell || topic === MISSED) backInTouch();
  }

  function startListening() {
    const generation = ++currentListen;
    return notifier.listen(
      CHANNEL,
      (payload) => {
        if (generation === currentListen) heard(payload);
      },
      () => {
        // postgres.js listening again once its connection came back: whatever was said meanwhile never came.
        if (!listening || generation !== currentListen) return;
        deafSpell = true;
        outage.begin("deaf", { reason: "listen_reconnected" });
      },
    );
  }

  let stopListening = await startListening();
  listening = true;

  // Publishing doesn't wait for the database: events queue in order and go out together in one statement per tick (a
  // remote database costs one round trip per batch, not per event), one statement at a time, each within
  // `notifyTimeoutMs`. Delivery stays best effort, but a break is never silent.
  const waiting: string[] = [];
  let tickPlanned = false;
  let sending: Promise<void> | null = null;
  /** Events that never went out: the next statement carries the mark that has every replica's subscribers read again. */
  let owesMark = false;
  const mark = JSON.stringify({ t: MISSED, e: { type: "missed", replica } });

  async function notifyAll(batch: string[]) {
    if (notifier.notifyMany && batch.length > 1) {
      await notifier.notifyMany(CHANNEL, batch);
      return;
    }
    for (const payload of batch) await notifier.notify(CHANNEL, payload);
  }

  /** A statement's events are lost to every replica: the mark goes with the next statement that works. */
  function lostStatement(events: number, error: unknown) {
    owesMark = true;
    outage.failedStatements++;
    outage.begin(error instanceof TimedOut ? "notify_timeout" : "notify_failed", { events, error: String(error) });
  }

  /** Sends what waits, a statement at a time, until nothing does. */
  async function sendWaiting() {
    while (waiting.length > 0 || heartbeat.queued !== null) {
      const batch = waiting.splice(0, BATCH_MAX);
      const beat = heartbeat.queued;
      heartbeat.queued = null;
      if (beat !== null) batch.push(JSON.stringify({ t: HEARTBEAT, e: { type: "heartbeat", replica, n: beat } }));
      const carriesMark = owesMark;
      if (carriesMark) batch.push(mark);
      const settled = within(notifyAll(batch), notifyLostMs, "NOTIFY");
      try {
        await within(settled, notifyTimeoutMs, "NOTIFY");
      } catch (error) {
        // Merely slow: the queue goes on, and its events are missed only if it fails or never answers.
        if (error instanceof TimedOut) settled.catch((late: unknown) => lostStatement(batch.length, late));
        else lostStatement(batch.length, error);
        continue;
      }
      if (carriesMark) owesMark = false;
      if (beat !== null) {
        heartbeat.sent = beat;
        heartbeat.sentAt = Date.now();
      }
    }
  }

  function sendNow() {
    tickPlanned = false;
    // A statement on its way takes what was queued meanwhile when it is done.
    if (sending) return;
    sending = sendWaiting().finally(() => {
      sending = null;
      if (waiting.length > 0 || heartbeat.queued !== null) sendNow();
    });
  }

  function sendSoon() {
    if (tickPlanned) return;
    tickPlanned = true;
    // On the next tick: whatever this tick publishes goes in the same statement.
    setTimeout(sendNow, 0);
  }

  // The heartbeat: it must come back through the queue, NOTIFY and LISTEN like any event. postgres.js listens again
  // by itself when its connection closes, but not when the connection died without closing (a dropped network path),
  // and then every LISTEN or UNLISTEN sent on it hangs until the OS gives up, minutes later: the replica would hear
  // nothing, its sockets open and silent. A heartbeat that went out (NOTIFY works) and isn't heard back means a deaf
  // LISTEN: it is made again on a new connection, never waiting on the old one. One that couldn't go out says
  // nothing about the LISTEN: NOTIFY's own failures are counted above.
  let relistening: Promise<void> | null = null;
  let closed = false;

  function queueBeat() {
    if (closed) return;
    heartbeat.counter++;
    heartbeat.queued = heartbeat.counter;
    sendSoon();
  }

  async function listenAgain() {
    const previous = stopListening;
    if (notifier.restart) {
      await within(notifier.restart(), listenTimeoutMs, "dropping the LISTEN").catch(() => {});
    } else {
      within(previous(), listenTimeoutMs, "UNLISTEN").catch(() => {});
    }
    stopListening = await within(startListening(), listenTimeoutMs, "LISTEN");
    // Heard at once when it works: the subscribers read again now, not an interval later.
    queueBeat();
  }

  function relisten() {
    relistening = listenAgain()
      .catch((error: unknown) => {
        outage.failedRelistens++;
        if (outage.failedRelistens === 1) outage.tell("relisten_failed", { error: String(error) });
      })
      .finally(() => {
        relistening = null;
      });
  }

  function check() {
    if (closed || relistening) return;
    // Out long enough to have come back (half an interval: the statement may have waited in the queue).
    const unheard = heartbeat.sent > heartbeat.heard && Date.now() - heartbeat.sentAt >= heartbeatMs / 2;
    if (!unheard) {
      queueBeat();
      return;
    }
    deafSpell = true;
    outage.begin("deaf", { reason: "heartbeat_not_heard" });
    relisten();
  }

  const ticker = setInterval(check, heartbeatMs);
  (ticker as { unref?: () => void }).unref?.();

  return {
    async publish(topic, event) {
      const payload = JSON.stringify({ t: topic, e: event });
      const bytes = Buffer.byteLength(payload);
      if (bytes > MAX_NOTIFY_BYTES) throw new PayloadTooLargeError(bytes);
      waiting.push(payload);
      if (waiting.length > QUEUE_MAX) {
        const dropped = waiting.splice(0, waiting.length - QUEUE_MAX).length;
        owesMark = true;
        outage.begin("queue_full", { dropped });
      }
      sendSoon();
    },
    subscribe: (topic, handler) => subscribers.add(topic, handler),
    async close() {
      closed = true;
      clearInterval(ticker);
      heartbeat.queued = null;
      // What was queued still goes out (each statement within its time).
      sendNow();
      await sending;
      // A LISTEN being made again may finish after close starts: that one is removed too.
      await relistening;
      await within(stopListening(), listenTimeoutMs, "UNLISTEN").catch(() => {});
      await notifier.close?.().catch(() => {});
    },
  };
}
