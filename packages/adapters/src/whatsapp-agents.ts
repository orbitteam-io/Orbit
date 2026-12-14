/**
 * WhatsApp's own agent chats (ADR 0281): a person creates an agent in WhatsApp (Settings › Agents), copies its API key
 * and pastes it in Orbit. Its chat is one-to-one with the person who made it, and Meta verifies that person, so every
 * message on it is theirs. This is the client of that API (`/agent/v1`): updates by long polling (one poller per key,
 * no webhook), messages, read and typing statuses, and media. It knows nothing of Orbit: the engine decides what a
 * message means.
 *
 * The shapes follow WhatsApp's developer manual for the agent platform (v1): a poll answers
 * `{ object: "whatsapp_agent_platform", next_offset, entry: [{ changes: [{ field: "messages", value }] }] }`, where
 * `value` holds `messages`, `statuses` and `contacts` as the Cloud API's webhooks do, and a send takes the Cloud API's
 * message body with `messaging_product: "whatsapp"`.
 */

export const WHATSAPP_AGENTS_URL = "https://api.whatsapp.com/agent/v1";
/** Longest a poll may hold, in seconds. */
export const WHATSAPP_POLL_HOLD_S = 25;
/** One text message's longest body; longer replies go in order as several. */
export const WHATSAPP_TEXT_MAX = 4096;
export const WHATSAPP_CAPTION_MAX = 1024;
/** Per agent and rolling minute (the manual's numbers): polls, sends, statuses, and each media call. */
export const WHATSAPP_LIMITS = { polls: 15, messages: 12, statuses: 12, media: 12 } as const;
/** What a kind of file may weigh when sent; an image or sticker past it goes as a document. */
export const WHATSAPP_MEDIA_MAX = {
  image: 5 * 1024 * 1024,
  sticker: 500 * 1024,
  audio: 16 * 1024 * 1024,
  video: 16 * 1024 * 1024,
  document: 16 * 1024 * 1024,
} as const;
/** Where WhatsApp serves a received file's bytes. Nothing else is fetched with the key. */
const MEDIA_HOSTS = new Set(["lookaside.fbsbx.com"]);
const DOWNLOAD_CAP = 64 * 1024 * 1024;

export type WhatsAppMediaKind = keyof typeof WHATSAPP_MEDIA_MAX;

/**
 * Why a call failed, in the manual's own classes. `auth`: the key is wrong, rotated or the app was reinstalled.
 * `not_creator`: the address isn't the agent's maker. `conflict`: another poller holds this key. `rate_limited` and
 * `retryable`: nothing happened, try later. `ambiguous`: a write may have gone through. `rejected`: refused as sent
 * (too long, a bad file). `gone`: the file expired or never was.
 */
export type WhatsAppFailure =
  | "auth"
  | "not_creator"
  | "conflict"
  | "rate_limited"
  | "retryable"
  | "ambiguous"
  | "rejected"
  | "gone";

export class WhatsAppAgentError extends Error {
  constructor(
    readonly failure: WhatsAppFailure,
    readonly status: number,
    readonly code: number | null,
    readonly retryAfterS: number | null = null,
  ) {
    super(`WhatsApp agent API: ${failure} (${status}${code === null ? "" : `/${code}`})`);
    this.name = "WhatsAppAgentError";
  }
}

/** A received message, as much of it as Orbit reads. */
export interface WhatsAppInbound {
  id: string;
  /** The maker's opaque `user:` id: where replies go. It may change, for example with a new phone number. */
  from: string;
  timestamp: number | null;
  type: string;
  text: string | null;
  media: {
    kind: string;
    id: string;
    mimeType: string | null;
    sha256: string | null;
    caption: string | null;
    filename: string | null;
    voice: boolean;
  } | null;
  forwarded: boolean;
  /** The message of ours it quoted. */
  replyTo: string | null;
}

export interface WhatsAppUpdates {
  /** Null on an empty poll: keep the offset you have. */
  nextOffset: number | null;
  messages: WhatsAppInbound[];
  /** The maker's name and number as WhatsApp shows them, when it says. */
  contact: { name: string | null; number: string | null } | null;
}

export interface WhatsAppAgents {
  updates(key: string, input: { offset: number | null; timeoutS: number; limit?: number }): Promise<WhatsAppUpdates>;
  sendText(key: string, input: { to: string; text: string; replyTo?: string | null }): Promise<string>;
  sendMedia(
    key: string,
    input: { to: string; kind: WhatsAppMediaKind; mediaId: string; caption?: string | null; filename?: string | null },
  ): Promise<string>;
  /** Marks the message read and, with `typing`, shows the person that a reply is coming (25 seconds). */
  status(key: string, input: { messageId: string; typing: boolean }): Promise<void>;
  upload(key: string, input: { bytes: Uint8Array; type: string; filename: string }): Promise<string>;
  /** A received file's bytes, checked against its stated size and digest. */
  download(key: string, mediaId: string, maxBytes: number): Promise<{ bytes: Uint8Array; type: string }>;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function failureOf(status: number, code: number | null, path: string, write: boolean): WhatsAppFailure {
  if (status === 401 || code === 190) return "auth";
  if (status === 403 || code === 131005) return "not_creator";
  if (path.startsWith("/updates") && (status === 409 || code === 1752041)) return "conflict";
  if (status === 429 || code === 130429) return "rate_limited";
  if (status === 503) return "retryable";
  if (status >= 500) return write ? "ambiguous" : "retryable";
  if (status === 404 || status === 410 || code === 131009) return "gone";
  if (path.startsWith("/updates") && status === 400) return "auth";
  return "rejected";
}

async function errorOf(res: Response, path: string, write: boolean): Promise<WhatsAppAgentError> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: unknown } } | null;
  const code = typeof body?.error?.code === "number" ? body.error.code : null;
  const after = Number(res.headers.get("retry-after"));
  return new WhatsAppAgentError(
    failureOf(res.status, code, path, write),
    res.status,
    code,
    Number.isFinite(after) && after > 0 ? after : null,
  );
}

const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);

const MEDIA_KINDS = new Set(["image", "audio", "video", "document", "sticker"]);

type Part = Record<string, unknown>;
const objectPart = (value: unknown): Part => (value && typeof value === "object" ? (value as Part) : {});
const parts = (value: unknown) => (Array.isArray(value) ? value.map(objectPart) : []);

function mediaOf(container: Part, kind: string): WhatsAppInbound["media"] {
  if (!MEDIA_KINDS.has(kind)) return null;
  const part = objectPart(container[kind]);
  const id = str(part.id);
  if (!id) return null;
  return {
    kind,
    id,
    mimeType: str(part.mime_type),
    sha256: str(part.sha256),
    caption: str(part.caption),
    filename: str(part.filename),
    voice: part.voice === true,
  };
}

/** Only provider media ids reach the downloader. Labels and body text are never treated as actions. */
function messageContent(m: Part, type: string): Pick<WhatsAppInbound, "text" | "media"> {
  const content = objectPart(m[type]);
  if (type === "text") return { text: str(content.body), media: null };
  if (type === "button") return { text: str(content.text) ?? str(content.title), media: null };
  if (type === "interactive" || type === "buttons" || type === "template") {
    const components = parts(content.components);
    const component = (key: string) => components.find((p) => str(p.type)?.toLowerCase() === key);
    const header = objectPart(content.header ?? component("header"));
    const body = objectPart(content.body ?? component("body"));
    const sources = [header, ...parts(header.parameters), content];
    const media =
      sources
        .map((h) => mediaOf(h, str(h.type)?.toLowerCase() ?? [...MEDIA_KINDS].find((k) => k in h) ?? ""))
        .find(Boolean) ?? null;
    const params = parts(body.parameters)
      .map((p) => str(p.text))
      .filter(Boolean)
      .join("\n");
    const text =
      str(objectPart(content.button_reply).title) ??
      str(objectPart(content.list_reply).title) ??
      str(body.text) ??
      str(content.body) ??
      str(content.text) ??
      str(params) ??
      media?.caption ??
      str(header.text) ??
      null;
    return { media, text };
  }
  const media = mediaOf(m, type);
  return { media, text: media?.caption ?? null };
}

/** One message of a poll's `value.messages`, or null when it is malformed (skipped, never guessed). */
export function parseInbound(raw: unknown): WhatsAppInbound | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  const id = str(m.id);
  const from = str(m.from);
  const type = str(m.type);
  if (!id || !from || !type) return null;
  const context = (m.context ?? null) as Record<string, unknown> | null;
  const ts = Number(m.timestamp);
  const content = messageContent(m, type);
  const { media, text } = content;
  return {
    id,
    from,
    timestamp: Number.isFinite(ts) && ts > 0 ? ts : null,
    type,
    text,
    media,
    forwarded: context?.forwarded === true || context?.frequently_forwarded === true,
    replyTo: str(context?.id) ?? str(context?.message_id),
  };
}

/** A poll's body read into messages; a body that isn't the platform's is an error, not an empty poll. */
export function parseUpdates(body: unknown): WhatsAppUpdates {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.object !== "whatsapp_agent_platform" || !Number.isInteger(b.next_offset)) {
    throw new WhatsAppAgentError("retryable", 200, null);
  }
  const messages: WhatsAppInbound[] = [];
  let contact: WhatsAppUpdates["contact"] = null;
  for (const entry of Array.isArray(b.entry) ? b.entry : []) {
    const changes = (entry as { changes?: unknown })?.changes;
    for (const change of Array.isArray(changes) ? changes : []) {
      const c = change as { field?: unknown; value?: Record<string, unknown> };
      if (c.field !== "messages" || !c.value) continue;
      for (const raw of Array.isArray(c.value.messages) ? c.value.messages : []) {
        const m = parseInbound(raw);
        if (m) messages.push(m);
      }
      const first = (Array.isArray(c.value.contacts) ? c.value.contacts[0] : null) as Record<string, unknown> | null;
      if (first) {
        contact = {
          name: str((first.profile as Record<string, unknown> | undefined)?.name),
          number: str(first.wa_id),
        };
      }
    }
  }
  return { nextOffset: b.next_offset as number, messages, contact };
}

/** The real client. `base` may point at a test server: https, or http on localhost only. */
export function createWhatsAppAgents(options: { fetch?: FetchLike; base?: string } = {}): WhatsAppAgents {
  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const base = (options.base ?? WHATSAPP_AGENTS_URL).replace(/\/$/, "");
  const baseHost = new URL(base).hostname;
  const call = async (key: string, path: string, init: RequestInit & { write: boolean; timeoutMs: number }) => {
    const res = await doFetch(`${base}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${key}`, ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(init.timeoutMs),
      redirect: "manual",
    }).catch((error: unknown) => {
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new WhatsAppAgentError(timedOut && init.write ? "ambiguous" : "retryable", 0, null);
    });
    if (!res.ok && res.status !== 204) throw await errorOf(res, path, init.write);
    return res;
  };
  const postJson = async (key: string, path: string, body: Record<string, unknown>) => {
    const res = await call(key, path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", ...body }),
      write: true,
      timeoutMs: 60_000,
    });
    return (await res.json().catch(() => null)) as Record<string, unknown> | null;
  };
  const sentId = (body: Record<string, unknown> | null) => {
    const id = str((Array.isArray(body?.messages) ? body.messages[0] : null)?.id);
    if (!id) throw new WhatsAppAgentError("ambiguous", 200, null);
    return id;
  };
  return {
    async updates(key, input) {
      const timeoutS = Math.max(0, Math.min(WHATSAPP_POLL_HOLD_S, Math.round(input.timeoutS)));
      const params = new URLSearchParams({ timeout: String(timeoutS), limit: String(input.limit ?? 50) });
      if (input.offset !== null) params.set("offset", String(input.offset));
      const res = await call(key, `/updates?${params}`, {
        method: "GET",
        write: false,
        timeoutMs: (timeoutS + 15) * 1000,
      });
      if (res.status === 204) return { nextOffset: null, messages: [], contact: null };
      return parseUpdates(await res.json().catch(() => null));
    },
    async sendText(key, input) {
      return sentId(
        await postJson(key, "/messages", {
          to: input.to,
          type: "text",
          text: { body: input.text.slice(0, WHATSAPP_TEXT_MAX), preview_url: false },
          ...(input.replyTo ? { context: { message_id: input.replyTo } } : {}),
        }),
      );
    },
    async sendMedia(key, input) {
      const part: Record<string, unknown> = { id: input.mediaId };
      if (input.caption && input.kind !== "sticker" && input.kind !== "audio") {
        part.caption = input.caption.slice(0, WHATSAPP_CAPTION_MAX);
      }
      if (input.filename && input.kind === "document") part.filename = input.filename;
      return sentId(await postJson(key, "/messages", { to: input.to, type: input.kind, [input.kind]: part }));
    },
    async status(key, input) {
      await postJson(key, "/statuses", {
        status: "read",
        message_id: input.messageId,
        ...(input.typing ? { typing_indicator: { type: "text" } } : {}),
      });
    },
    async upload(key, input) {
      const form = new FormData();
      form.set("messaging_product", "whatsapp");
      form.set("type", input.type);
      form.set("file", new Blob([input.bytes], { type: input.type }), input.filename);
      const res = await call(key, "/media", { method: "POST", body: form, write: true, timeoutMs: 90_000 });
      const id = str(((await res.json().catch(() => null)) as Record<string, unknown> | null)?.id);
      if (!id) throw new WhatsAppAgentError("ambiguous", 200, null);
      return id;
    },
    async download(key, mediaId, maxBytes) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(mediaId)) throw new WhatsAppAgentError("gone", 404, null);
      const res = await call(key, `/media/${mediaId}`, { method: "GET", write: false, timeoutMs: 20_000 });
      const info = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const url = str(info?.url);
      const size = typeof info?.file_size === "number" ? info.file_size : null;
      const cap = Math.min(maxBytes, DOWNLOAD_CAP);
      if (!url || (size !== null && size > cap)) throw new WhatsAppAgentError("rejected", 413, null);
      const where = new URL(url);
      if (
        where.protocol !== "https:" ||
        where.username ||
        (!MEDIA_HOSTS.has(where.hostname) && where.hostname !== baseHost)
      ) {
        throw new WhatsAppAgentError("rejected", 400, null);
      }
      const got = await doFetch(url, {
        headers: { authorization: `Bearer ${key}`, "accept-encoding": "identity" },
        signal: AbortSignal.timeout(45_000),
        redirect: "manual",
      }).catch(() => {
        throw new WhatsAppAgentError("retryable", 0, null);
      });
      if (got.status === 404 || got.status === 410) throw new WhatsAppAgentError("gone", got.status, null);
      if (got.status !== 200)
        throw new WhatsAppAgentError(got.status >= 500 ? "retryable" : "rejected", got.status, null);
      const bytes = new Uint8Array(await got.arrayBuffer());
      if (bytes.byteLength > cap || (size !== null && bytes.byteLength !== size)) {
        throw new WhatsAppAgentError("rejected", 413, null);
      }
      const digest = str(info?.sha256);
      if (digest) {
        const hex = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
        const b64 = Buffer.from(hex, "hex").toString("base64");
        if (digest.toLowerCase() !== hex && digest !== b64) throw new WhatsAppAgentError("rejected", 422, null);
      }
      return { bytes, type: str(info?.mime_type) ?? got.headers.get("content-type") ?? "application/octet-stream" };
    },
  };
}

/** WhatsApp's own text marks from Markdown: bold `*`, italics `_`, strike `~`; links and lists stay as written. */
export function toWhatsAppText(markdown: string): string {
  // Bold goes through a mark no text holds, so the italics rule after it can't read it as a single star.
  const BOLD = "\u0000";
  return markdown
    .replace(/```[a-z0-9]*\n?([\s\S]*?)```/gi, "```$1```")
    .replace(/\*\*([^*\n]+)\*\*/g, `${BOLD}$1${BOLD}`)
    .replace(/__([^_\n]+)__/g, `${BOLD}$1${BOLD}`)
    .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?![*\w])/g, "$1_$2_")
    .replace(/~~([^~\n]+)~~/g, "~$1~")
    .replace(/^#{1,6}\s+(.+)$/gm, `${BOLD}$1${BOLD}`)
    .replaceAll(BOLD, "*")
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label: string, url: string) =>
      label === url ? url : `${label} (${url})`,
    );
}

/** Text cut into WhatsApp-sized pieces, at a paragraph, then a line, then a space, never inside a word if avoidable. */
export function splitWhatsAppText(text: string, max = WHATSAPP_TEXT_MAX): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max);
    const cut = Math.max(window.lastIndexOf("\n\n"), window.lastIndexOf("\n"), window.lastIndexOf(" "));
    const at = cut > max / 2 ? cut : max;
    out.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * A voice note's length from its Ogg container: the last page's granule position at Opus's 48 kHz. WhatsApp sends no
 * duration, and the voice rules weigh bytes against length (ADR 0187 §3). Null for anything that isn't Ogg Opus.
 */
export function oggOpusDurationMs(bytes: Uint8Array): number | null {
  if (bytes.length < 28 || bytes[0] !== 0x4f || bytes[1] !== 0x67 || bytes[2] !== 0x67 || bytes[3] !== 0x53)
    return null;
  for (let i = bytes.length - 27; i >= 0; i--) {
    if (
      bytes[i] === 0x4f &&
      bytes[i + 1] === 0x67 &&
      bytes[i + 2] === 0x67 &&
      bytes[i + 3] === 0x53 &&
      bytes[i + 4] === 0
    ) {
      const view = new DataView(bytes.buffer, bytes.byteOffset + i + 6, 8);
      const granule = Number(view.getBigUint64(0, true));
      if (!Number.isFinite(granule) || granule <= 0) return null;
      return Math.round(granule / 48);
    }
  }
  return null;
}
