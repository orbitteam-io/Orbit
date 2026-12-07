import type { LiveActivityMessage, PushMessage, PushResult, PushSender } from "../kinds";
import { base64url, gone, mapLimit, notSent, pemToDer } from "../shared";
import { createNodeHttp2Client, type Http2Client } from "./http2";
import {
  APNS_ACTIVITY_TOKEN,
  APNS_CONCURRENCY,
  APNS_ORIGIN,
  APNS_PUSH_TOKEN,
  APNS_SANDBOX_ORIGIN,
  APNS_TOKEN_TTL_MS,
  type ApnsKey,
  apnsLiveActivityRequest,
  apnsReason,
  apnsRequest,
  apnsResultOf,
} from "./requests";

/** Apple refuses a token made again more often than this: a refused one is replaced at most this often. */
const FORCED_REFRESH_EVERY_MS = 20 * 60_000;
/** Apple's reasons that mean our provider token, not the device, is wrong. */
const PROVIDER_TOKEN_REASONS = new Set(["InvalidProviderToken", "ExpiredProviderToken"]);
const TIMEOUT_DEFAULT_MS = 10_000;

/** The provider token: `{ alg: ES256, kid }.{ iss: team, iat }`, signed with the .p8 key. */
export async function apnsProviderToken(key: ApnsKey, signingKey: CryptoKey, now = Date.now()): Promise<string> {
  const header = base64url(JSON.stringify({ alg: "ES256", kid: key.keyId }));
  const claims = base64url(JSON.stringify({ iss: key.teamId, iat: Math.floor(now / 1000) }));
  const signed = `${header}.${claims}`;
  // WebCrypto's ECDSA signature is already JWS's form (r ‖ s, 64 bytes).
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKey,
    new TextEncoder().encode(signed),
  );
  return `${signed}.${base64url(new Uint8Array(signature))}`;
}

type Answer = { status: number; body: string };
/** Makes one request's headers and body, fresh for each attempt. */
type Build = () => { headers: Record<string, string>; body: unknown };

const refusesProviderToken = (answer: Answer) =>
  answer.status === 403 && PROVIDER_TOKEN_REASONS.has(apnsReason(answer.body));

/**
 * The iPhones' `PushSender`, Live Activities included (ADR 0210). Answers every message (never throws): sent,
 * unregistered (410, `Unregistered`, `BadDeviceToken`, `DeviceTokenNotForTopic`, a token that isn't hex), retryable
 * (429, 5xx, the network) or a final failure (a key Apple refuses, an app that isn't one of `appIds`, other 4xx).
 *
 * `appIds` are the apps this key pushes to (`APNS_APP_IDS`): a message naming another is refused before it
 * leaves, since one key signs for every app of its team; one naming none goes to the first. A token belongs
 * to one of Apple's two environments, and the app says which when it registers; one Apple calls
 * `BadDeviceToken` there is tried once on the other, so a build that told it wrong still gets its push.
 * The provider token is shared by every send; one Apple refuses is made again once, at most every 20 minutes.
 */
export function createApnsPushSender(options: {
  key: ApnsKey;
  appIds: readonly string[];
  http2?: Http2Client;
  timeoutMs?: number;
  now?: () => number;
}): PushSender & Required<Pick<PushSender, "sendLiveActivity">> & { close(): void } {
  const { key, appIds } = options;
  const http2 = options.http2 ?? createNodeHttp2Client();
  const timeoutMs = options.timeoutMs ?? TIMEOUT_DEFAULT_MS;
  const now = options.now ?? Date.now;
  let importing: Promise<CryptoKey> | null = null;
  let held: { token: string; madeAt: number } | null = null;
  let making: Promise<string> | null = null;
  let lastForcedAt = Number.NEGATIVE_INFINITY;

  /** The .p8 key, imported once; a failed import is tried again next time. */
  function signingKey(): Promise<CryptoKey> {
    if (importing === null) {
      const algorithm = { name: "ECDSA", namedCurve: "P-256" };
      const attempt = crypto.subtle.importKey("pkcs8", pemToDer(key.key), algorithm, false, ["sign"]);
      attempt.catch(() => {
        if (importing === attempt) importing = null;
      });
      importing = attempt;
    }
    return importing;
  }

  async function makeToken(): Promise<string> {
    const madeAt = now();
    const token = await apnsProviderToken(key, await signingKey(), madeAt);
    held = { token, madeAt };
    return token;
  }

  /** The provider token every send shares, made again once it is 50 minutes old. */
  function providerToken(): Promise<string> {
    if (held && now() - held.madeAt < APNS_TOKEN_TTL_MS) return Promise.resolve(held.token);
    making ??= makeToken().finally(() => {
      making = null;
    });
    return making;
  }

  function post(to: string, build: Build, sandbox: boolean, token: string): Promise<Answer> {
    const { headers, body } = build();
    return http2.request(sandbox ? APNS_SANDBOX_ORIGIN : APNS_ORIGIN, {
      path: `/3/device/${to}`,
      headers: { authorization: `bearer ${token}`, ...headers },
      body: JSON.stringify(body),
      timeoutMs,
    });
  }

  /**
   * One push to `to`: the app checked against `appIds`, the provider token made again once when Apple refuses it,
   * and a `BadDeviceToken` tried once on the other environment.
   */
  async function deliver(
    to: string,
    apns: { topic?: string; sandbox?: boolean } | undefined,
    build: (app: string) => Build,
  ): Promise<PushResult> {
    const app = apns?.topic ?? appIds[0];
    if (!app || !appIds.includes(app)) {
      return notSent(to, false, `the app ${app ?? "(none)"} is not one this server pushes to (APNS_APP_IDS)`);
    }
    const request = build(app);
    const sandbox = apns?.sandbox === true;
    let token: string;
    try {
      token = await providerToken();
    } catch (error) {
      return notSent(to, false, `the APNs key can't sign: ${String(error)}`);
    }
    try {
      let answer = await post(to, request, sandbox, token);
      if (refusesProviderToken(answer)) {
        const refusal = `APNs refused our provider token (${apnsReason(answer.body)}): check APNS_KEY, APNS_KEY_ID and APNS_TEAM_ID`;
        // One new token, at most every 20 minutes; refused again, the key or its ids are wrong.
        if (held?.token === token) {
          if (now() - lastForcedAt < FORCED_REFRESH_EVERY_MS) return notSent(to, false, refusal);
          held = null;
          lastForcedAt = now();
        }
        token = await providerToken();
        answer = await post(to, request, sandbox, token);
        if (refusesProviderToken(answer)) return notSent(to, false, refusal);
      }
      if (answer.status === 400 && apnsReason(answer.body) === "BadDeviceToken") {
        // A token of the other environment answers this way: tried there once before it counts as gone.
        const elsewhere = await post(to, request, !sandbox, token).catch(() => null);
        if (elsewhere?.status === 200) return { token: to, ok: true, unregistered: false };
      }
      return apnsResultOf(to, answer.status, answer.body);
    } catch (error) {
      return notSent(to, true, `could not reach APNs: ${String(error)}`);
    }
  }

  async function sendOne(message: PushMessage): Promise<PushResult> {
    if (!APNS_PUSH_TOKEN.test(message.to)) return gone(message.to, "not an APNs device token");
    return deliver(message.to, message.apns, (app) => () => apnsRequest(message, app, now()));
  }

  /** A Live Activity push (ADR 0210): its own push type and topic, on the same connection and provider token. */
  async function sendLiveOne(message: LiveActivityMessage): Promise<PushResult> {
    if (!APNS_ACTIVITY_TOKEN.test(message.to)) return gone(message.to, "not an APNs activity token");
    return deliver(message.to, message.apns, (app) => () => apnsLiveActivityRequest(message, app, now()));
  }

  return {
    id: "apns",
    send: (messages) => mapLimit(messages, APNS_CONCURRENCY, sendOne),
    sendLiveActivity: (messages) => mapLimit(messages, APNS_CONCURRENCY, sendLiveOne),
    close: () => http2.close(),
  };
}
