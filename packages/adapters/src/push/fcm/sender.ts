import type { PushMessage, PushResult, PushSender } from "../kinds";
import { base64url, mapLimit, notSent, pemToDer } from "../shared";
import {
  FCM_CONCURRENCY,
  FCM_SCOPE,
  FCM_URL,
  type FcmErrorBody,
  type FcmServiceAccount,
  fcmMessage,
  fcmResultOf,
  GOOGLE_TOKEN_URL,
} from "./message";

/** An access token is refreshed this long before it expires. */
const REFRESH_EARLY_MS = 5 * 60_000;
/** What an access token lives when Google doesn't say. */
const TOKEN_SECONDS_DEFAULT = 3600;
const TIMEOUT_DEFAULT_MS = 10_000;

/** The service account's signed JWT asking for an FCM access token (RFC 7523). */
export async function fcmAssertion(account: FcmServiceAccount, key: CryptoKey, now = Date.now()): Promise<string> {
  const iat = Math.floor(now / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claims = {
    iss: account.clientEmail,
    scope: FCM_SCOPE,
    aud: account.tokenUri ?? GOOGLE_TOKEN_URL,
    iat,
    exp: iat + 3600,
  };
  const signed = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(signed));
  return `${signed}.${base64url(new Uint8Array(signature))}`;
}

/** Getting an access token failed; `retryable` says whether a later try may work. */
class FcmAuthError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = "FcmAuthError";
    this.retryable = retryable;
  }
}

/**
 * Android's `PushSender`. Answers every message (never throws): sent, unregistered (`UNREGISTERED`,
 * `SENDER_ID_MISMATCH`, a malformed token), retryable (429, 5xx, the network, Google's token endpoint
 * unavailable) or a final failure (a key Google refuses, other 4xx). The access token is shared by every
 * send until five minutes before it expires; a 401 gets one new token and one more try.
 */
export function createFcmPushSender(options: {
  serviceAccount: FcmServiceAccount;
  fetch?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}): PushSender {
  const send = options.fetch ?? fetch;
  const account = options.serviceAccount;
  const timeoutMs = options.timeoutMs ?? TIMEOUT_DEFAULT_MS;
  const now = options.now ?? Date.now;
  const endpoint = `${FCM_URL}/v1/projects/${encodeURIComponent(account.projectId)}/messages:send`;
  const tokenEndpoint = account.tokenUri ?? GOOGLE_TOKEN_URL;
  let importing: Promise<CryptoKey> | null = null;
  let held: { token: string; expiresAt: number } | null = null;
  let fetching: Promise<string> | null = null;

  /** The account's key, imported once; a failed import is tried again next time. */
  function signingKey(): Promise<CryptoKey> {
    if (importing === null) {
      const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
      const attempt = crypto.subtle.importKey("pkcs8", pemToDer(account.privateKey), algorithm, false, ["sign"]);
      attempt.catch(() => {
        if (importing === attempt) importing = null;
      });
      importing = attempt;
    }
    return importing;
  }

  /** Trades a fresh assertion for an access token. Throws `FcmAuthError`. */
  async function fetchAccessToken(): Promise<string> {
    let assertion: string;
    try {
      assertion = await fcmAssertion(account, await signingKey(), now());
    } catch (error) {
      throw new FcmAuthError(`the Firebase service account's key can't sign: ${String(error)}`, false);
    }
    let res: Response;
    try {
      res = await send(tokenEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new FcmAuthError(`could not reach Google's token endpoint: ${String(error)}`, true);
    }
    const answer = (await res.json().catch(() => ({}))) as {
      access_token?: unknown;
      expires_in?: unknown;
      error?: unknown;
    };
    if (!res.ok || typeof answer.access_token !== "string") {
      const why = typeof answer.error === "string" ? `: ${answer.error}` : "";
      const retryable = res.status === 429 || res.status >= 500;
      throw new FcmAuthError(`Google refused the Firebase service account (${res.status})${why}`, retryable);
    }
    const seconds = typeof answer.expires_in === "number" ? answer.expires_in : TOKEN_SECONDS_DEFAULT;
    held = { token: answer.access_token, expiresAt: now() + seconds * 1000 };
    return answer.access_token;
  }

  /** A valid access token, fetched once for every send waiting on it. */
  function accessToken(): Promise<string> {
    if (held && held.expiresAt - REFRESH_EARLY_MS > now()) return Promise.resolve(held.token);
    fetching ??= fetchAccessToken().finally(() => {
      fetching = null;
    });
    return fetching;
  }

  async function post(message: PushMessage, token: string): Promise<{ status: number; payload: FcmErrorBody }> {
    const res = await send(endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(fcmMessage(message)),
      signal: AbortSignal.timeout(timeoutMs),
    });
    // Read either way: an unread body keeps its connection from being reused (FCM answers the message's name).
    const payload = (await res.json().catch(() => ({}))) as FcmErrorBody;
    return { status: res.status, payload: res.ok ? {} : payload };
  }

  async function sendOne(message: PushMessage): Promise<PushResult> {
    const to = message.to;
    try {
      let token = await accessToken();
      let answer = await post(message, token);
      if (answer.status === 401) {
        // Expired or revoked early: one new token, one more try.
        if (held?.token === token) held = null;
        token = await accessToken();
        answer = await post(message, token);
        if (answer.status === 401) return notSent(to, false, "FCM refused our access token (401)");
      }
      return fcmResultOf(to, answer.status, answer.payload);
    } catch (error) {
      if (error instanceof FcmAuthError) return notSent(to, error.retryable, error.message);
      return notSent(to, true, `could not reach FCM: ${String(error)}`);
    }
  }

  return {
    id: "fcm",
    send: (messages) => mapLimit(messages, FCM_CONCURRENCY, sendOne),
  };
}
