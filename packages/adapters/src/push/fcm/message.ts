import type { PushMessage, PushResult } from "../kinds";

/** The fields of a service account JSON this sender uses. */
export interface FcmServiceAccount {
  projectId: string;
  clientEmail: string;
  /** PKCS #8 PEM (`-----BEGIN PRIVATE KEY-----`). */
  privateKey: string;
  /** Default: Google's token endpoint. */
  tokenUri?: string;
}

export const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const FCM_URL = "https://fcm.googleapis.com";
/** How long FCM keeps a push for a phone that is away. */
export const FCM_TTL_SECONDS = 86_400;
/** The Android notification channel the app creates for its notifications (`ensureAndroidChannel`). */
export const FCM_ANDROID_CHANNEL = "default";
/**
 * An FCM registration token as the Android app gets it from `getDevicePushTokenAsync` (ADR 0152): opaque,
 * about 150 to 200 characters of base64url and colons. Capped well under what a unique index takes. The
 * push relay refuses anything else, and its client never sends it one.
 */
export const FCM_PUSH_TOKEN = /^[A-Za-z0-9_:-]{32,2048}$/;
/** Requests in flight at once (one request per message). */
export const FCM_CONCURRENCY = 10;

/**
 * The FCM HTTP v1 request body of one message. Always a data message (no `notification` block), so
 * expo-notifications' messaging service gets it whether the app is open, in the background or closed: it
 * presents `title` and `message` on the `channelId` channel and hands `body` (the data, as JSON) to the app
 * as the notification's data. `high` wakes the phone right away; otherwise FCM's normal priority, which
 * may wait for a good moment. No `collapse_key`: FCM keeps only four of them per phone, so a phone that was
 * away would lose pushes.
 */
export function fcmMessage(m: PushMessage) {
  const android = { priority: m.priority === "high" ? "HIGH" : "NORMAL", ttl: `${FCM_TTL_SECONDS}s` };
  const data = {
    title: m.title,
    message: m.body,
    body: JSON.stringify(m.data),
    channelId: FCM_ANDROID_CHANNEL,
    sound: "default",
  };
  return { message: { token: m.to, android, data } };
}

export type FcmErrorBody = {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: { "@type"?: string; errorCode?: string; fieldViolations?: { field?: string }[] }[];
  };
};

/** FCM's codes that mean the token never reaches a phone with our project again. */
const TOKEN_GONE_CODES = new Set(["UNREGISTERED", "SENDER_ID_MISMATCH"]);

/** What FCM's answer to one message means for its token. */
export function fcmResultOf(token: string, status: number, payload: FcmErrorBody): PushResult {
  if (status >= 200 && status < 300) return { token, ok: true, unregistered: false };
  const details = payload.error?.details ?? [];
  const code = details.find((detail) => detail.errorCode)?.errorCode ?? payload.error?.status ?? "";
  const said = payload.error?.message ?? "";
  let error = `FCM answered ${status}`;
  if (code) error += ` ${code}`;
  if (said) error += `: ${said.slice(0, 200)}`;
  // Uninstalled, or a token of another Firebase project (a build of another app): never reachable with ours.
  // FCM says which (`UNREGISTERED` comes with its 404); a bare 404 is about the request (a project id that
  // isn't one), and taking it for the token would delete every Android phone.
  if (TOKEN_GONE_CODES.has(code)) return { token, ok: false, unregistered: true, error };
  const blamesToken =
    details.some((detail) => detail.fieldViolations?.some((violation) => violation.field === "message.token")) ||
    /registration token/i.test(said);
  if (status === 400 && blamesToken) return { token, ok: false, unregistered: true, error };
  const retryable = status === 429 || status >= 500;
  return { token, ok: false, unregistered: false, retryable, error };
}
