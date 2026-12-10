import {
  InstagramError,
  type InstagramEvent,
  type InstagramMessaging,
  type KeyWrapper,
  splitInstagramText,
  toInstagramText,
} from "@cyryx-orbit/adapters";
import { type Database, eq, schema } from "@cyryx-orbit/db";
import { serverText } from "@cyryx-orbit/i18n";
import { type AppLocale, isAppLocale } from "@cyryx-orbit/i18n/locale";
import { openSecret, sealSecret, sha256 } from "../crypto";
import { personLocale } from "../requester";
import { RIGHT_HAND_DEFAULTS } from "../right-hand";
import { keplerFor } from "../right-hand-proactive";
import { INSTAGRAM_SURFACE, instagramOn } from "./config";
import { closePushed, pushableDelivery, type SurfaceDeliveryView } from "./deliveries";
import { postFromSurface, type SurfaceInboundDeps, type SurfacePost } from "./inbound";
import { activeLink, claimLink, normalizeLinkCode, takeSurfaceCap, unlinkExternal } from "./links";

/**
 * Direct messages to this server's own Instagram account as a surface the server carries itself (ADR 0283). People
 * link it the bridge's way (ADR 0187): the app makes a code, the person opens the account's chat from it (the code
 * rides as the `ig.me` link's `ref`, or they type it), and confirms the sender in the app. Then what they write is
 * posted in their DM with the right hand, and its replies come back here. Meta's webhook brings the messages in;
 * a job (`surface.push`) sends the replies.
 */

const { instanceSecrets } = schema;

export type InstagramDeps = SurfaceInboundDeps & {
  instagram: InstagramMessaging;
  token: InstagramToken;
  /** A link Meta fetches a reply's file from (ADR 0170 §4); null on a server the internet doesn't reach. */
  mediaLink?: (orgId: string, artifactId: string) => Promise<string | null>;
  log?: {
    info(message: string, data?: Record<string, unknown>): void;
    warn(message: string, data?: Record<string, unknown>): void;
  };
};

/** A received file's bytes Orbit takes. */
const INBOUND_MAX_BYTES = 16 * 1024 * 1024;
/** What a sender with no link hears, at most once a day. */
const INTRO_EVERY = { limit: 1, windowMs: 86_400_000 };
/** The words that end a link from the chat, as the consent line promises. */
const STOP_WORDS = new Set(["stop", "parar", "pare"]);

// ── The account's token ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * The account's long-lived token: `INSTAGRAM_ACCESS_TOKEN` first, then each refreshed one, sealed in
 * `instance_secrets` with a digest of the token it grew from, so a new value in the environment starts over from it.
 * Refreshed once a week (Meta's tokens last 60 days and refresh from a day old). Unified login's never expires.
 */
export interface InstagramToken {
  current(): Promise<string>;
  /** Refreshes when the token in use is a week old or its age is unknown. True when it refreshed. */
  refreshIfDue(now?: Date): Promise<boolean>;
}

const TOKEN_NAME = "instagram_token";
const TOKEN_AAD = `instance-secret|${TOKEN_NAME}`;
const REFRESH_AFTER_MS = 7 * 86_400_000;
const REREAD_MS = 60_000;

export function createInstagramToken(deps: {
  db: Database;
  keyWrapper: KeyWrapper;
  keyWrappers: KeyWrapper[];
  envToken: string;
  instagram: Pick<InstagramMessaging, "refresh" | "unified">;
  now?: () => number;
}): InstagramToken {
  const now = deps.now ?? Date.now;
  const seed = sha256(deps.envToken).slice(0, 32);
  let cached: { token: string; at: Date | null; readAt: number } | null = null;

  async function read(): Promise<{ token: string; at: Date | null }> {
    if (cached && now() - cached.readAt < REREAD_MS) return cached;
    const [row] = await deps.db.select().from(instanceSecrets).where(eq(instanceSecrets.name, TOKEN_NAME));
    let found: { token: string; at: Date | null } = { token: deps.envToken, at: null };
    if (row) {
      const opened = await openSecret(
        deps.keyWrappers,
        { ciphertext: row.ciphertext, wrappedDataKey: row.wrappedDataKey, kekId: row.kekId },
        TOKEN_AAD,
      ).catch(() => null);
      const kept = opened ? (JSON.parse(opened) as { token?: unknown; seed?: unknown }) : null;
      if (kept && kept.seed === seed && typeof kept.token === "string")
        found = { token: kept.token, at: row.updatedAt };
    }
    cached = { ...found, readAt: now() };
    return found;
  }

  return {
    async current() {
      return (await read()).token;
    },
    async refreshIfDue(at = new Date(now())) {
      // Unified login's system-user token never expires: there is nothing to refresh.
      if (deps.instagram.unified) return false;
      const { token, at: refreshedAt } = await read();
      if (refreshedAt && at.getTime() - refreshedAt.getTime() < REFRESH_AFTER_MS) return false;
      const fresh = await deps.instagram.refresh(token);
      const sealed = await sealSecret(deps.keyWrapper, JSON.stringify({ token: fresh.token, seed }), TOKEN_AAD);
      const values = { ...sealed, keyHint: fresh.token.slice(-4), updatedAt: at };
      await deps.db
        .insert(instanceSecrets)
        .values({ name: TOKEN_NAME, ...values })
        .onConflictDoUpdate({ target: instanceSecrets.name, set: values });
      cached = { token: fresh.token, at, readAt: now() };
      return true;
    },
  };
}

// ── Messages in ─────────────────────────────────────────────────────────────────────────────────────────────────

const localeOf = (locale: string | null | undefined): AppLocale => (locale && isAppLocale(locale) ? locale : "en");

/** A line sent now, outside any delivery: what a sender hears about linking. Best effort. */
async function say(deps: InstagramDeps, to: string, text: string) {
  try {
    const token = await deps.token.current();
    for (const piece of splitInstagramText(text)) await deps.instagram.sendText(token, { to, text: piece });
  } catch (error) {
    deps.log?.warn("instagram line not sent", { error: String(error) });
  }
}

/** How a sender shows in the app: their @username and name as Instagram tells them. */
async function senderOf(deps: InstagramDeps, igsid: string) {
  try {
    const p = await deps.instagram.profile(await deps.token.current(), igsid);
    return { display: p.username ? `@${p.username}` : null, profileName: p.name };
  } catch {
    return { display: null, profileName: null };
  }
}

const FILE_KINDS = new Set(["image", "video", "audio", "file"]);
const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/mpeg": "mp3",
  "application/pdf": "pdf",
};

/** A linked sender's message as the surface's post, its files fetched; null when nothing in it is carried. */
async function postOf(deps: InstagramDeps, event: InstagramEvent): Promise<SurfacePost | null> {
  const files: SurfacePost["files"] = [];
  for (const [i, a] of event.attachments.entries()) {
    if (!FILE_KINDS.has(a.type)) continue;
    const got = await deps.instagram.download(a.url, INBOUND_MAX_BYTES);
    files.push({ name: `${a.type}-${i + 1}.${EXTENSIONS[got.type] ?? "bin"}`, type: got.type, bytes: got.bytes });
  }
  // A shared post or reel comes as its link: carried as words, so the right hand can open it.
  const shared = event.attachments.filter((a) => !FILE_KINDS.has(a.type)).map((a) => a.url);
  const text = [event.text, ...shared].filter(Boolean).join("\n") || null;
  if (!text && files.length === 0) return null;
  return {
    surfaceId: INSTAGRAM_SURFACE.id,
    externalId: event.sender,
    inboundId: event.mid ?? `${event.sender}:${event.timestamp ?? ""}`,
    text,
    replyTo: null,
    files,
    voice: null,
  };
}

/** A code the event carries: the `ig.me` link's `ref`, or a message that is only a code. */
function codeIn(event: InstagramEvent): string | null {
  if (event.ref) return normalizeLinkCode(event.ref);
  return event.text ? normalizeLinkCode(event.text.trim()) : null;
}

/**
 * One event of the webhook. A code links the sender (pending until they confirm in the app); `stop` ends their link;
 * a linked sender's message is posted; anyone else hears once a day how to link. The account's own echoes, deleted
 * messages and what the surface is off for are skipped.
 */
export async function handleInstagramEvent(deps: InstagramDeps, event: InstagramEvent): Promise<void> {
  if (!instagramOn() || event.echo || event.deleted) return;
  const linked = await activeLink(deps.db, event.sender, INSTAGRAM_SURFACE.id);
  const words = event.text?.trim().toLowerCase() ?? "";
  if (linked && STOP_WORDS.has(words)) {
    const locale = localeOf(await personLocale(deps.db, linked.userId));
    await unlinkExternal(deps, event.sender, "asked", INSTAGRAM_SURFACE.id);
    await say(deps, event.sender, serverText(locale, "chat.body.instagramStopped"));
    return;
  }
  // A linked sender's own words that happen to look like a code stay words; a code from a link they opened doesn't.
  const code = !linked || event.ref ? codeIn(event) : null;
  if (code) {
    await takeSurfaceCap(deps, "claims");
    if (
      !(await deps.rateLimiter.consume(`instagram-claim:${event.sender}`, { limit: 10, windowMs: 3_600_000 })).allowed
    )
      return;
    try {
      const sender = await senderOf(deps, event.sender);
      const claimed = await claimLink(deps, {
        externalId: event.sender,
        display: sender.display,
        profileName: sender.profileName,
        code,
        surfaceId: INSTAGRAM_SURFACE.id,
      });
      await say(deps, event.sender, serverText(localeOf(claimed.locale), "chat.body.instagramConfirm"));
    } catch (error) {
      const why = (error as { code?: unknown }).code;
      if (why === "surface.code_gone") await say(deps, event.sender, serverText("en", "chat.body.instagramCodeGone"));
      else if (why === "surface.taken") await say(deps, event.sender, serverText("en", "chat.body.instagramTaken"));
      else throw error;
    }
    return;
  }
  if (!linked) {
    if (event.kind !== "message") return;
    if ((await deps.rateLimiter.consume(`instagram-intro:${event.sender}`, INTRO_EVERY)).allowed) {
      await say(deps, event.sender, serverText("en", "chat.body.instagramIntro"));
    }
    return;
  }
  if (event.kind !== "message") return;
  const token = await deps.token.current();
  // Seen, and "typing…" while the right hand works: best effort, never in the way of the message.
  await deps.instagram.action(token, { to: event.sender, action: "mark_seen" }).catch(() => null);
  await deps.instagram.action(token, { to: event.sender, action: "typing_on" }).catch(() => null);
  const post = await postOf(deps, event);
  if (post) await postFromSurface(deps, post);
}

/**
 * Meta's webhook body, its signature already checked: each event handled in turn. One that fails is logged and
 * skipped, so Meta isn't asked to send the whole body again for it.
 */
export async function handleInstagramWebhook(deps: InstagramDeps, events: InstagramEvent[]): Promise<number> {
  let handled = 0;
  for (const event of events) {
    try {
      await handleInstagramEvent(deps, event);
      handled++;
    } catch (error) {
      deps.log?.warn("instagram event skipped", {
        code: (error as { code?: unknown }).code ?? (error as Error).name,
      });
    }
  }
  return handled;
}

// ── Replies out ─────────────────────────────────────────────────────────────────────────────────────────────────

/** A delivery as Instagram text: the words without marks, a question's choices numbered, a card's link to the app. */
export function instagramTextOf(view: SurfaceDeliveryView): string {
  const parts: string[] = [];
  if (view.text.trim()) parts.push(toInstagramText(view.text));
  if (view.choices?.length) {
    const list = view.choices.map((c, i) => `${i + 1}. ${c}`).join("\n");
    // Without a card the list is answered here: a reply with one number picks it (`answers.ts`).
    parts.push(view.card ? list : `${list}\n\n${serverText(localeOf(view.locale), "chat.body.surfacePickHint")}`);
  }
  if (view.card) parts.push(serverText(localeOf(view.locale), "chat.body.surfaceOpenInApp", { url: view.card.url }));
  return parts.join("\n\n");
}

const attachmentKind = (contentType: string): "image" | "video" | "audio" | "file" =>
  /^image\/(jpeg|png|gif|webp)$/.test(contentType)
    ? "image"
    : /^video\//.test(contentType)
      ? "video"
      : /^audio\//.test(contentType)
        ? "audio"
        : "file";

/**
 * Job `surface.push` for an Instagram delivery: the "linked" line, or a reply's files (by a link Meta fetches) then its
 * words in Instagram-sized pieces. Past Meta's 24-hour window, a token it refuses, or a person it no longer reaches,
 * falls back to the in-app notification. A failure that sent nothing is thrown, so the job tries again; one that may
 * have sent something closes it as sent rather than risk saying it twice.
 */
export async function pushInstagramDelivery(
  deps: InstagramDeps,
  deliveryId: string,
): Promise<"sent" | "unsent" | "skipped"> {
  const found = await pushableDelivery({ db: deps.db, pubsub: deps.pubsub, artifacts: deps.artifacts }, deliveryId);
  if (!found || found.link.surface !== INSTAGRAM_SURFACE.id) return "skipped";
  const { view, link } = found;
  const giveUp = async () => {
    await closePushed(deps, deliveryId, "unsent");
    return "unsent" as const;
  };
  if (view.kind === "nudge") return giveUp();
  const to = link.externalId;
  const token = await deps.token.current();
  let sentAny = false;
  try {
    if (view.kind === "linked") {
      const kepler = await keplerFor(deps.db, view.orgId, link.userId);
      const text = serverText(localeOf(view.locale), "chat.body.instagramLinked", {
        assistant: kepler?.name ?? RIGHT_HAND_DEFAULTS.name,
      });
      await deps.instagram.sendText(token, { to, text });
      return closeSent(deps, deliveryId);
    }
    for (const file of view.files) {
      const url = await deps.mediaLink?.(view.orgId, file.id);
      if (!url) continue;
      await deps.instagram.sendAttachment(token, { to, type: attachmentKind(file.contentType), url });
      sentAny = true;
    }
    for (const piece of splitInstagramText(instagramTextOf(view))) {
      await deps.instagram.sendText(token, { to, text: piece });
      sentAny = true;
    }
  } catch (error) {
    if (error instanceof InstagramError) {
      if (sentAny || error.failure === "ambiguous") return closeSent(deps, deliveryId);
      if (error.failure === "window" || error.failure === "auth" || error.failure === "rejected") {
        if (error.failure === "auth") deps.log?.warn("instagram token refused", { status: error.status });
        return giveUp();
      }
    }
    // Nothing went out: the job tries again, and the fallback still has it after five minutes.
    throw error;
  }
  return closeSent(deps, deliveryId);
}

async function closeSent(deps: InstagramDeps, deliveryId: string) {
  await closePushed(deps, deliveryId, "sent");
  return "sent" as const;
}
