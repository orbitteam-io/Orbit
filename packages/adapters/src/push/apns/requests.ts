import type { LiveActivityMessage, PushMessage, PushResult } from "../kinds";

/** The team's APNs auth key (`APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`). */
export interface ApnsKey {
  /** The .p8 file: PKCS #8 PEM of a P-256 key. */
  key: string;
  keyId: string;
  teamId: string;
}

export const APNS_ORIGIN = "https://api.push.apple.com";
export const APNS_SANDBOX_ORIGIN = "https://api.sandbox.push.apple.com";
/** How long APNs keeps a push for a phone that is away. */
export const APNS_TTL_SECONDS = 86_400;
/** A provider token is used this long, then made again. */
export const APNS_TOKEN_TTL_MS = 50 * 60_000;
/** Requests in flight at once (one request per message, all on one connection). */
export const APNS_CONCURRENCY = 10;
/**
 * An APNs device token as the iPhone app gets it from `getDevicePushTokenAsync` (ADR 0178): hex, 32 bytes
 * today (Apple says they may grow). The push relay refuses anything else, and its client never sends it one.
 */
export const APNS_PUSH_TOKEN = /^[0-9a-fA-F]{64,200}$/;
/** An iPhone app's id: its bundle id (reverse DNS), which is its APNs topic. */
export const APNS_APP_ID = /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+){1,10}$/;
export const APNS_APP_ID_MAX = 155;
/** A notification category's id (`aps.category`), as the app registers its own (a notification's kind). */
export const APNS_CATEGORY = /^[A-Za-z0-9._-]{1,64}$/;

/** Whether `id` can be a bundle id. */
export const apnsAppIdValid = (id: string) => id.length <= APNS_APP_ID_MAX && APNS_APP_ID.test(id);

/**
 * A Live Activity's push token or an app's push-to-start token (ADR 0210), as the app hands them over: hex, longer
 * than a device token today, so a wider bound.
 */
export const APNS_ACTIVITY_TOKEN = /^[0-9a-fA-F]{64,400}$/;
/** How long APNs keeps a Live Activity's start or update for a phone that is away: later, it is old news. */
export const LIVE_ACTIVITY_TTL_SECONDS = 3600;
/** And its end: until the system would have ended the activity by itself (8 hours). */
export const LIVE_ACTIVITY_END_TTL_SECONDS = 8 * 3600;
/** The APNs topic of an app's Live Activities: its bundle id with Apple's suffix. */
export const liveActivityTopic = (appId: string) => `${appId}.push-type.liveactivity`;

/** The headers every APNs request carries: its topic, push type, priority and when Apple may drop it. */
function apnsHeaders(topic: string, pushType: string, priority: string, expiresAt: number): Record<string, string> {
  return {
    "apns-topic": topic,
    "apns-push-type": pushType,
    "apns-priority": priority,
    "apns-expiration": String(expiresAt),
    "content-type": "application/json",
  };
}

/**
 * One message's APNs request: its headers and JSON body. An alert with the title, the text and the default
 * sound; the deep link data under `body`, where expo-notifications reads a notification's data; `category`
 * names the buttons the app registered for it. Always priority 10: Apple delivers 5 when it suits the phone's
 * battery, which may be minutes later, and every push here is something a person is told about. A day's
 * expiration, so a phone that was away still gets it.
 */
export function apnsRequest(m: PushMessage, topic: string, now = Date.now()) {
  const aps: Record<string, unknown> = { alert: { title: m.title, body: m.body }, sound: "default" };
  if (m.category) aps.category = m.category;
  return {
    headers: apnsHeaders(topic, "alert", "10", Math.floor(now / 1000) + APNS_TTL_SECONDS),
    body: { aps, body: m.data },
  };
}

/** The `aps` of a Live Activity push, in Apple's field names. */
type LiveActivityAps = {
  timestamp: LiveActivityMessage["timestamp"];
  event: LiveActivityMessage["event"];
  "content-state": { name: string; props: string };
  "stale-date"?: number;
  "dismissal-date"?: number;
  alert?: { title: string; body: string };
  "attributes-type"?: string;
  attributes?: LiveActivityMessage["attributes"];
  "input-push-token"?: 1;
};

/**
 * One Live Activity push's APNs request (ADR 0210): Apple's `liveactivity` push type on the app's Live Activity topic,
 * the message's priority, and `aps` with the event, its time and the content state as given (`props` stays a JSON
 * string: expo-widgets decodes it), plus a start's alert, attributes and request for the activity's own token.
 */
export function apnsLiveActivityRequest(m: LiveActivityMessage, appId: string, now = Date.now()) {
  const keptSeconds = m.event === "end" ? LIVE_ACTIVITY_END_TTL_SECONDS : LIVE_ACTIVITY_TTL_SECONDS;
  const aps: LiveActivityAps = {
    timestamp: m.timestamp,
    event: m.event,
    "content-state": { name: m.contentState.name, props: m.contentState.props },
  };
  if (m.staleDate !== undefined) aps["stale-date"] = m.staleDate;
  if (m.dismissalDate !== undefined) aps["dismissal-date"] = m.dismissalDate;
  if (m.alert) aps.alert = { title: m.alert.title, body: m.alert.body };
  if (m.attributesType) aps["attributes-type"] = m.attributesType;
  if (m.attributes) aps.attributes = m.attributes;
  if (m.inputPushToken) aps["input-push-token"] = 1;
  return {
    headers: apnsHeaders(
      liveActivityTopic(appId),
      "liveactivity",
      String(m.priority),
      Math.floor(now / 1000) + keptSeconds,
    ),
    body: { aps },
  };
}

/** Apple's reasons that mean the token never reaches this app on a device again. */
const TOKEN_GONE_REASONS = new Set(["Unregistered", "BadDeviceToken", "DeviceTokenNotForTopic"]);

/** Apple's `reason` in an answer's body (at most 80 characters), or "" when it gives none. */
export function apnsReason(body: string): string {
  let reason: unknown;
  try {
    reason = (JSON.parse(body) as { reason?: unknown }).reason;
  } catch {
    // Not JSON, or JSON that isn't an object with fields (`null`).
    return "";
  }
  return typeof reason === "string" ? reason.slice(0, 80) : "";
}

/** What APNs' answer to one message means for its token. */
export function apnsResultOf(token: string, status: number, body: string): PushResult {
  if (status === 200) return { token, ok: true, unregistered: false };
  const reason = apnsReason(body);
  const error = reason ? `APNs answered ${status} ${reason}` : `APNs answered ${status}`;
  // Uninstalled (410), no token of this environment, or a token of another app: never reachable as registered.
  if (status === 410 || TOKEN_GONE_REASONS.has(reason)) return { token, ok: false, unregistered: true, error };
  const retryable = status === 429 || status >= 500;
  return { token, ok: false, unregistered: false, retryable, error };
}
