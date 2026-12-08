import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Direct messages to one Instagram professional account, this server's own (ADR 0283), through Meta's Instagram API:
 * with Instagram login (`graph.instagram.com`, the account as `/me`, a token refreshed every 60 days), or with Unified
 * login, the only way Meta offers to apps made since late 2026 (`graph.facebook.com`, the account by its id, a
 * system-user token that never expires). The webhook's events in, text and attachments out. Meta signs each webhook body with the
 * app's secret (`X-Hub-Signature-256`). It knows nothing of Orbit: the engine decides what a message means and who
 * sent it.
 *
 * A reply may go only within 24 hours of the person's last message (Meta's messaging window); past it Meta refuses
 * the send (`window`). Text is at most 1000 bytes of UTF-8 per message.
 */

export const INSTAGRAM_GRAPH_URL = "https://graph.instagram.com/v25.0";
/** Unified login's host: a system-user token works only here. */
export const INSTAGRAM_UNIFIED_GRAPH_URL = "https://graph.facebook.com/v25.0";
/** The webhook fields Orbit reads: messages and opened `ig.me` links. */
export const INSTAGRAM_WEBHOOK_FIELDS = "messages,messaging_referrals";
/** One message's longest text, in bytes of UTF-8. */
export const INSTAGRAM_TEXT_MAX_BYTES = 1000;
/** Where Instagram serves a received file. Nothing else is fetched from a webhook's address. */
const MEDIA_HOST = /(^|\.)(cdninstagram\.com|fbcdn\.net|fbsbx\.com)$/;
const DOWNLOAD_CAP = 25 * 1024 * 1024;

/**
 * Why a call failed. `auth`: the token is wrong, expired or revoked. `window`: past the 24 hours since the person's
 * last message. `rate_limited` and `retryable`: nothing happened, try later. `ambiguous`: a send may have gone
 * through. `rejected`: refused as sent (a person who blocked the account, a bad attachment).
 */
export type InstagramFailure = "auth" | "window" | "rate_limited" | "retryable" | "ambiguous" | "rejected";

export class InstagramError extends Error {
  constructor(
    readonly failure: InstagramFailure,
    readonly status: number,
    readonly code: number | null,
    readonly subcode: number | null = null,
  ) {
    super(`Instagram API: ${failure} (${status}${code === null ? "" : `/${code}`}${subcode ? `/${subcode}` : ""})`);
    this.name = "InstagramError";
  }
}

/** One event of the webhook, as much of it as Orbit reads: a message, or the person opening a link with `ref`. */
export interface InstagramEvent {
  /** The person's Instagram-scoped id: where replies go. */
  sender: string;
  /** The account the event is for. */
  recipient: string;
  timestamp: number | null;
  kind: "message" | "referral";
  /** The message's id; null for a referral. */
  mid: string | null;
  text: string | null;
  attachments: { type: string; url: string }[];
  /** The `ref` of the `ig.me` link the person opened, with their message or alone. */
  ref: string | null;
  /** Sent by the account itself (its own replies come back as echoes). */
  echo: boolean;
  deleted: boolean;
}

export interface InstagramMessaging {
  sendText(token: string, input: { to: string; text: string }): Promise<string | null>;
  /** An image, video or audio file Meta fetches from `url`; `file` for anything else. */
  sendAttachment(
    token: string,
    input: { to: string; type: "image" | "video" | "audio" | "file"; url: string },
  ): Promise<string | null>;
  /** `mark_seen` and `typing_on`. Best effort: the caller ignores what fails. */
  action(token: string, input: { to: string; action: "mark_seen" | "typing_on" }): Promise<void>;
  /** The account the token is for. */
  me(token: string): Promise<{ id: string; username: string | null }>;
  /** A person's username and name as Instagram shows them, when Meta tells. */
  profile(token: string, igsid: string): Promise<{ username: string | null; name: string | null }>;
  /** A fresh long-lived token for one at least a day old: its 60 days start again. Instagram login only. */
  refresh(token: string): Promise<{ token: string; expiresInS: number | null }>;
  /** Subscribes this app to the account's messages and opened links, which Meta sends only once asked. */
  subscribe?(token: string): Promise<void>;
  /** True with Unified login: the token never expires, so nothing refreshes it. */
  readonly unified?: boolean;
  download(url: string, maxBytes: number): Promise<{ bytes: Uint8Array; type: string }>;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const rec = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** Whether `header` (`sha256=<hex>`) signs `raw` with the app's secret. */
export function instagramSignatureOk(appSecret: string, raw: string, header: string | null): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(raw, "utf8").digest("hex");
  const given = header.slice("sha256=".length).toLowerCase();
  return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

/** The events of one webhook body (`object: "instagram"`); anything else, or a shape it can't read, is none. */
export function parseInstagramWebhook(body: unknown): InstagramEvent[] {
  const b = rec(body);
  if (b?.object !== "instagram" || !Array.isArray(b.entry)) return [];
  const events: InstagramEvent[] = [];
  for (const entry of b.entry) {
    const messaging = rec(entry)?.messaging;
    if (!Array.isArray(messaging)) continue;
    for (const item of messaging) {
      const m = rec(item);
      const sender = str(rec(m?.sender)?.id);
      const recipient = str(rec(m?.recipient)?.id);
      if (!m || !sender || !recipient) continue;
      const message = rec(m.message);
      const referral = rec(m.referral) ?? rec(message?.referral);
      if (message) {
        const attachments = (Array.isArray(message.attachments) ? message.attachments : [])
          .map((a) => {
            const at = rec(a);
            const url = str(rec(at?.payload)?.url);
            const type = str(at?.type);
            return url && type ? { type, url } : null;
          })
          .filter((a): a is { type: string; url: string } => a !== null);
        events.push({
          sender,
          recipient,
          timestamp: num(m.timestamp),
          kind: "message",
          mid: str(message.mid),
          text: str(message.text),
          attachments,
          ref: str(referral?.ref),
          echo: message.is_echo === true,
          deleted: message.is_deleted === true,
        });
      } else if (referral) {
        events.push({
          sender,
          recipient,
          timestamp: num(m.timestamp),
          kind: "referral",
          mid: null,
          text: null,
          attachments: [],
          ref: str(referral.ref),
          echo: false,
          deleted: false,
        });
      }
    }
  }
  return events;
}

/** Meta's error classes, by its error codes: https://developers.facebook.com/docs/graph-api/guides/error-handling */
async function errorOf(res: Response, write: boolean): Promise<InstagramError> {
  const body = rec(await res.json().catch(() => null));
  const error = rec(body?.error);
  const code = num(error?.code);
  const subcode = num(error?.error_subcode);
  const status = res.status;
  if (code === 190 || code === 102 || status === 401) return new InstagramError("auth", status, code, subcode);
  // Outside the 24-hour window.
  if (code === 10 && (subcode === 2534022 || subcode === 2018278)) {
    return new InstagramError("window", status, code, subcode);
  }
  if (status === 429 || code === 4 || code === 17 || code === 32 || code === 613) {
    return new InstagramError("rate_limited", status, code, subcode);
  }
  if (status >= 500 || code === 1 || code === 2) {
    return new InstagramError(write ? "ambiguous" : "retryable", status, code, subcode);
  }
  return new InstagramError("rejected", status, code, subcode);
}

/**
 * The real client. `accountId`: the account's Instagram id, for Unified login (on `graph.facebook.com`, where `/me` is
 * the system user, so every path names the account). `base` may point at a test server.
 */
export function createInstagramMessaging(
  options: { fetch?: FetchLike; base?: string; accountId?: string } = {},
): InstagramMessaging {
  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const account = options.accountId ?? null;
  if (account !== null && !/^\d{1,32}$/.test(account)) throw new Error("Instagram account id must be digits");
  const base = (options.base ?? (account ? INSTAGRAM_UNIFIED_GRAPH_URL : INSTAGRAM_GRAPH_URL)).replace(/\/$/, "");
  const self = account ? `/${account}` : "/me";
  const call = async (
    token: string,
    path: string,
    init: { method: "GET" | "POST"; body?: Record<string, unknown>; write: boolean },
  ) => {
    const res = await doFetch(`${base}${path}`, {
      method: init.method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(30_000),
      redirect: "manual",
    }).catch((error: unknown) => {
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new InstagramError(timedOut && init.write ? "ambiguous" : "retryable", 0, null);
    });
    if (!res.ok) throw await errorOf(res, init.write);
    return rec(await res.json().catch(() => null));
  };
  const send = async (token: string, body: Record<string, unknown>) =>
    str((await call(token, `${self}/messages`, { method: "POST", body, write: true }))?.message_id);
  return {
    ...(account ? { unified: true } : {}),
    sendText: (token, input) => send(token, { recipient: { id: input.to }, message: { text: input.text } }),
    sendAttachment: (token, input) =>
      send(token, {
        recipient: { id: input.to },
        message: { attachment: { type: input.type, payload: { url: input.url } } },
      }),
    async action(token, input) {
      await call(token, `${self}/messages`, {
        method: "POST",
        body: { recipient: { id: input.to }, sender_action: input.action },
        write: true,
      });
    },
    async me(token) {
      const fields = account ? "id,username" : "user_id,username";
      const body = await call(token, `${self}?fields=${fields}`, { method: "GET", write: false });
      const id = str(body?.user_id) ?? str(body?.id);
      if (!id) throw new InstagramError("rejected", 200, null);
      return { id, username: str(body?.username) };
    },
    async profile(token, igsid) {
      if (!/^\d{1,32}$/.test(igsid)) return { username: null, name: null };
      const body = await call(token, `/${igsid}?fields=username,name`, { method: "GET", write: false });
      return { username: str(body?.username), name: str(body?.name) };
    },
    async subscribe(token) {
      await call(token, `${self}/subscribed_apps?subscribed_fields=${INSTAGRAM_WEBHOOK_FIELDS}`, {
        method: "POST",
        write: false,
      });
    },
    async refresh(token) {
      if (account) throw new InstagramError("rejected", 400, null);
      const params = new URLSearchParams({ grant_type: "ig_refresh_token", access_token: token });
      const res = await doFetch(`${new URL(base).origin}/refresh_access_token?${params}`, {
        method: "GET",
        signal: AbortSignal.timeout(30_000),
        redirect: "manual",
      }).catch(() => {
        throw new InstagramError("retryable", 0, null);
      });
      if (!res.ok) throw await errorOf(res, false);
      const body = rec(await res.json().catch(() => null));
      const fresh = str(body?.access_token);
      if (!fresh) throw new InstagramError("rejected", 200, null);
      return { token: fresh, expiresInS: num(body?.expires_in) };
    },
    async download(url, maxBytes) {
      const cap = Math.min(maxBytes, DOWNLOAD_CAP);
      let where: URL;
      try {
        where = new URL(url);
      } catch {
        throw new InstagramError("rejected", 400, null);
      }
      if (where.protocol !== "https:" || where.username || where.password || !MEDIA_HOST.test(where.hostname)) {
        throw new InstagramError("rejected", 400, null);
      }
      const got = await doFetch(where.toString(), {
        headers: { "accept-encoding": "identity" },
        signal: AbortSignal.timeout(45_000),
        redirect: "manual",
      }).catch(() => {
        throw new InstagramError("retryable", 0, null);
      });
      if (got.status !== 200) {
        throw new InstagramError(got.status >= 500 ? "retryable" : "rejected", got.status, null);
      }
      const length = Number(got.headers.get("content-length") ?? "0");
      if (length > cap) throw new InstagramError("rejected", 413, null);
      const bytes = new Uint8Array(await got.arrayBuffer());
      if (bytes.byteLength > cap) throw new InstagramError("rejected", 413, null);
      return { bytes, type: got.headers.get("content-type")?.split(";")[0]?.trim() || "application/octet-stream" };
    },
  };
}

/**
 * Markdown as Instagram shows it: plain text, since Instagram draws no marks. Bold, italics and strike lose their
 * marks, headings stay as their words, and a link becomes `label (url)`.
 */
export function toInstagramText(markdown: string): string {
  return markdown
    .replace(/```[a-z0-9]*\n?([\s\S]*?)```/gi, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?![*\w])/g, "$1$2")
    .replace(/(^|[^_\w])_([^_\s][^_\n]*?)_(?![_\w])/g, "$1$2")
    .replace(/~~([^~\n]+)~~/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/^#{1,6}\s+(.+)$/gm, "$1")
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label: string, url: string) =>
      label === url ? url : `${label} (${url})`,
    );
}

const bytesOf = (s: string) => Buffer.byteLength(s, "utf8");

/**
 * Text cut into pieces of at most `max` bytes of UTF-8, at a paragraph, then a line, then a space; a word longer than
 * a piece is cut between characters, never inside one.
 */
export function splitInstagramText(text: string, max = INSTAGRAM_TEXT_MAX_BYTES): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (bytesOf(rest) > max) {
    // The longest prefix that fits, by whole characters.
    let fit = 0;
    let used = 0;
    for (const ch of rest) {
      const size = bytesOf(ch);
      if (used + size > max) break;
      used += size;
      fit += ch.length;
    }
    const window = rest.slice(0, fit);
    const cut = Math.max(window.lastIndexOf("\n\n"), window.lastIndexOf("\n"), window.lastIndexOf(" "));
    const at = cut > fit / 2 ? cut : fit;
    out.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}
