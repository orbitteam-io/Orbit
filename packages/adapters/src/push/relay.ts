import { APNS_ACTIVITY_TOKEN, APNS_PUSH_TOKEN } from "./apns/requests";
import { FCM_PUSH_TOKEN } from "./fcm/message";
import { type LiveActivityMessage, PushError, type PushMessage, type PushResult, type PushSender } from "./kinds";
import { gone, skipped } from "./shared";

/** Where an installation keeps what the relay gave it (the engine stores it sealed in the database). */
export interface RelayCredentials {
  get(): Promise<{ instanceId: string; secret: string } | null>;
  save(credentials: { instanceId: string; secret: string }): Promise<void>;
  clear(): Promise<void>;
}

type Credentials = { instanceId: string; secret: string };

/** The relay takes at most this many messages per request. */
export const PUSH_RELAY_BATCH = 100;

const TIMEOUT_DEFAULT_MS = 15_000;

type RelayErrorBody = { error?: { code?: string; message?: string; params?: { retryable?: unknown } } };
type RegisterBody = RelayErrorBody & { instanceId?: unknown; secret?: unknown };

/** A push the relay answers it sends none of. */
const relaySendsNone = (token: string) => skipped(token, "the push relay sends none");

/** One of the relay's results, as the installation reads it. */
function resultOf(token: string, said: Partial<PushResult>): PushResult {
  if (said.ok === true) return { token, ok: true, unregistered: false };
  if (said.skipped === true) return relaySendsNone(token);
  const error = typeof said.error === "string" ? said.error : "error";
  if (said.unregistered === true) return { token, ok: false, unregistered: true, error };
  return { token, ok: false, unregistered: false, retryable: said.retryable === true, error };
}

/** A Live Activity push as the relay takes it (ADR 0210): every field Apple gets, nothing else. */
function relayActivityOf(m: LiveActivityMessage) {
  const activity: Record<string, unknown> = {
    to: m.to,
    event: m.event,
    contentState: { name: m.contentState.name, props: m.contentState.props },
    timestamp: m.timestamp,
    priority: m.priority,
  };
  if (m.staleDate !== undefined) activity.staleDate = m.staleDate;
  if (m.dismissalDate !== undefined) activity.dismissalDate = m.dismissalDate;
  if (m.alert) activity.alert = { title: m.alert.title, body: m.alert.body };
  if (m.attributesType) activity.attributesType = m.attributesType;
  if (m.attributes) activity.attributes = m.attributes;
  if (m.inputPushToken) activity.inputPushToken = true;
  if (m.apns) activity.apns = m.apns;
  return activity;
}

/** A message as the relay takes it. */
function relayMessageOf(m: PushMessage) {
  const message: Record<string, unknown> = {
    to: m.to,
    platform: m.platform,
    title: m.title,
    body: m.body,
    data: m.data,
  };
  if (m.priority) message.priority = m.priority;
  // An iPhone's app and environment, and the buttons its notification shows (ADR 0178).
  if (m.platform === "ios") {
    if (m.apns) message.apns = m.apns;
    if (m.category) message.category = m.category;
  }
  return message;
}

/**
 * A refused request as a `PushError`. Blocked installations and bad requests don't retry; rate limits
 * and server errors do, unless the relay says otherwise.
 */
function failure(what: string, status: number, payload: RelayErrorBody): PushError {
  const code = payload.error?.code;
  const message = payload.error?.message;
  if (status === 403 && code === "blocked") {
    return new PushError(
      "this installation is blocked at the push relay: phone notifications are off until its operator lifts it",
      false,
      status,
    );
  }
  const hint = payload.error?.params?.retryable;
  const retryable = typeof hint === "boolean" ? hint : status === 429 || status >= 500;
  const detail = message ? `: ${message}` : code ? `: ${code}` : "";
  return new PushError(`${what} (${status})${detail}`, retryable, status);
}

/** The relay's results for a batch, or a retryable failure when there aren't one per message. */
function resultsFor(payload: { results?: unknown }, count: number): Partial<PushResult>[] {
  const results = Array.isArray(payload.results) ? (payload.results as Partial<PushResult>[]) : null;
  if (!results || results.length !== count) {
    throw new PushError("push relay answered with the wrong number of results", true);
  }
  return results;
}

/** Positions of the messages whose token passes `sendable`; the others answered as gone in `results`. */
function sortTokens<M extends { to: string }>(
  messages: M[],
  results: PushResult[],
  goneWhy: (message: M) => string | null,
): number[] {
  const sendable: number[] = [];
  messages.forEach((message, index) => {
    const why = goneWhy(message);
    if (why === null) sendable.push(index);
    else results[index] = gone(message.to, why);
  });
  return sendable;
}

/**
 * Phone pushes through the push relay (ADR 0152, ADR 0178). The phone app is one app in the stores, built
 * with Orbit's Firebase project and signed by its Apple team, whose service account and APNs key a
 * self-hosted server doesn't have. So the server sends through a relay that holds them: it registers itself
 * on first use (no account, nothing to configure), keeps the credentials the relay gave it, and sends the
 * messages it would send to Firebase or to Apple.
 *
 * A `PushSender` that sends through the relay at `url` (its base, e.g. `https://…/api/push-relay/v1`).
 * Registers lazily (`POST {url}/instances`) and saves the credentials. A 401 means the relay no longer
 * knows this installation: the server registers again once and retries once. A 403 `blocked` never
 * retries; a 429 or a relay failure does (the outbox retries). Message text is never logged. Live Activity
 * pushes (ADR 0210) go to `POST {url}/live-activities`; a relay that doesn't know that path sends none.
 */
export function createRelayPushSender(options: {
  url: string;
  credentials: RelayCredentials;
  fetch?: typeof fetch;
  version?: string;
  timeoutMs?: number;
}): PushSender {
  const send = options.fetch ?? fetch;
  const base = options.url.replace(/\/+$/, "");
  const userAgent = `orbit/${options.version ?? "dev"}`;
  const timeoutMs = options.timeoutMs ?? TIMEOUT_DEFAULT_MS;
  const store = options.credentials;
  let registering: Promise<Credentials> | null = null;

  async function registerNow(): Promise<Credentials> {
    let res: Response;
    try {
      res = await send(`${base}/instances`, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json", "user-agent": userAgent },
        body: JSON.stringify(options.version ? { version: options.version } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new PushError(`could not reach the push relay: ${String(error)}`, true);
    }
    const payload = (await res.json().catch(() => ({}))) as RegisterBody;
    if (!res.ok) throw failure("push relay refused the registration", res.status, payload);
    if (typeof payload.instanceId !== "string" || typeof payload.secret !== "string") {
      throw new PushError("push relay answered the registration without credentials", true, res.status);
    }
    const credentials = { instanceId: payload.instanceId, secret: payload.secret };
    await store.save(credentials);
    return credentials;
  }

  /** One registration at a time: concurrent sends on a fresh installation share it. */
  function register(): Promise<Credentials> {
    if (registering) return registering;
    const pending = registerNow().finally(() => {
      registering = null;
    });
    registering = pending;
    return pending;
  }

  /** The stored credentials, or new ones from a registration. */
  async function current(): Promise<Credentials> {
    return (await store.get()) ?? (await register());
  }

  /** POSTs `body` to `path` with the installation's credentials; on 401, registers again once. */
  async function call(path: string, body: unknown): Promise<unknown> {
    let credentials = await current();
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await send(`${base}${path}`, {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            "user-agent": userAgent,
            authorization: `Bearer ${credentials.instanceId}.${credentials.secret}`,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw new PushError(`could not reach the push relay: ${String(error)}`, true);
      }
      const payload = (await res.json().catch(() => ({}))) as RelayErrorBody;
      if (res.status === 401 && attempt === 0) {
        // Another send may have registered again already: use its credentials rather than clearing them.
        const stored = await store.get();
        if (stored && stored.instanceId !== credentials.instanceId) {
          credentials = stored;
        } else {
          await store.clear();
          credentials = await register();
        }
        continue;
      }
      if (!res.ok) throw failure("push relay refused the request", res.status, payload);
      return payload;
    }
  }

  return {
    id: "relay",
    async send(messages: PushMessage[]) {
      const results = new Array<PushResult>(messages.length);
      // The relay refuses a whole request over one token that can't be its platform's (an Expo token an older
      // build registered): such a token never reaches a phone through it, so it answers as gone here.
      const sendable = sortTokens(messages, results, (message) => {
        if (message.platform === "ios") return APNS_PUSH_TOKEN.test(message.to) ? null : "not an APNs device token";
        return FCM_PUSH_TOKEN.test(message.to) ? null : "not an FCM registration token";
      });
      for (let start = 0; start < sendable.length; start += PUSH_RELAY_BATCH) {
        const indexes = sendable.slice(start, start + PUSH_RELAY_BATCH);
        const batch = indexes.map((index) => messages[index] as PushMessage);
        const payload = (await call("/send", { messages: batch.map(relayMessageOf) })) as { results?: unknown };
        const said = resultsFor(payload, batch.length);
        // `skipped`: the relay sends nothing to this platform, and the device stays, as with no sender here.
        batch.forEach((message, n) => {
          results[indexes[n] as number] = resultOf(message.to, said[n] ?? {});
        });
      }
      return results;
    },
    async sendLiveActivity(messages: LiveActivityMessage[]) {
      const results = new Array<PushResult>(messages.length);
      const sendable = sortTokens(messages, results, (message) =>
        APNS_ACTIVITY_TOKEN.test(message.to) ? null : "not an APNs activity token",
      );
      for (let start = 0; start < sendable.length; start += PUSH_RELAY_BATCH) {
        const indexes = sendable.slice(start, start + PUSH_RELAY_BATCH);
        const batch = indexes.map((index) => messages[index] as LiveActivityMessage);
        let payload: { results?: unknown };
        try {
          payload = (await call("/live-activities", { activities: batch.map(relayActivityOf) })) as {
            results?: unknown;
          };
        } catch (error) {
          // A relay from before Live Activities: it sends none, as a server with no sender for them.
          if (error instanceof PushError && error.status === 404) {
            for (const index of indexes) results[index] = relaySendsNone(messages[index]?.to ?? "");
            continue;
          }
          throw error;
        }
        const said = resultsFor(payload, batch.length);
        batch.forEach((message, n) => {
          results[indexes[n] as number] = resultOf(message.to, said[n] ?? {});
        });
      }
      return results;
    },
  };
}
