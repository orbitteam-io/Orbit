import {
  type KeyWrapper,
  oggOpusDurationMs,
  splitWhatsAppText,
  toWhatsAppText,
  WHATSAPP_MEDIA_MAX,
  WHATSAPP_POLL_HOLD_S,
  WhatsAppAgentError,
  type WhatsAppAgents,
  type WhatsAppInbound,
  type WhatsAppMediaKind,
} from "@cyryx-orbit/adapters";
import { and, asc, type Database, eq, isNull, schema, sql } from "@cyryx-orbit/db";
import { serverText } from "@cyryx-orbit/i18n";
import { isAppLocale } from "@cyryx-orbit/i18n/locale";
import { artifactFile } from "../artifacts";
import { openSecret, sealSecret, sha256 } from "../crypto";
import {
  ConflictError,
  ForbiddenError,
  isUniqueViolation,
  NotFoundError,
  TooManyError,
  ValidationError,
} from "../errors";
import { publishUserEvent } from "../events";
import { getMembership } from "../organizations";
import { surfaceAgentFor } from "./agent";
import { WHATSAPP_SURFACE, whatsappOn } from "./config";
import { closePushed, pushableDelivery, type SurfaceDeliveryView } from "./deliveries";
import { postFromSurface, type SurfaceInboundDeps, type SurfacePost } from "./inbound";
import { queueLinkedEmail } from "./links";

/**
 * WhatsApp's own agent chats as a surface the server carries itself (ADR 0281). A person makes an agent in WhatsApp,
 * pastes its key here, and talks to the workspace's right hand from that chat: this module links the key, polls it
 * (one poller per key, held by a lease) and sends the right hand's replies back. Everything else, what a message
 * becomes, what a surface turn may do, the PIN page and the fallback to the app, is the surface's (ADR 0187, 0226).
 */

const { surfaceLinks, whatsappAgentKeys, organizations, agents } = schema;

/** WhatsApp lets a person add this many agents; each chat answers as one of theirs here. */
export const WHATSAPP_MAX_AGENTS = 5;

export type WhatsAppDeps = SurfaceInboundDeps & {
  keyWrappers: KeyWrapper[];
  whatsapp: WhatsAppAgents;
  /** Where the "linked" email's undo points; null on a server that sends no email. */
  publicUrl?: string | null;
  log?: {
    info(message: string, data?: Record<string, unknown>): void;
    warn(message: string, data?: Record<string, unknown>): void;
  };
};

/** How long a poll holds the key's lease past its own wait. */
const LEASE_SLACK_MS = 30_000;
/** At least this between two polls of one key: under WhatsApp's 15 a minute, with room for a retry. */
export const WHATSAPP_POLL_GAP_MS = 4_500;
/** After WhatsApp refuses the key: the person pastes a new one, and nothing is tried for a day meanwhile. */
const PAUSE_REFUSED_MS = 24 * 3_600_000;
/** Another poller held the key (a second server, or another app the person gave the same key). */
const PAUSE_CONFLICT_MS = 60_000;
/** A received file's bytes Orbit takes. */
const INBOUND_MAX_BYTES = 16 * 1024 * 1024;

const KEY_SHAPE = /^[\x21-\x7e]{16,512}$/;
const aadOf = (linkId: string) => `whatsapp-agent-key|${linkId}`;
/** The link's sender id: one key is one chat with one person, so a digest of the key names them. */
export const whatsappExternalId = (key: string) => `key:${sha256(key).slice(0, 40)}`;

export interface WhatsAppLinkView {
  id: string;
  orgId: string | null;
  orgName: string | null;
  keyHint: string;
  /** The number and name WhatsApp shows of the person, once they wrote. Shown only. */
  display: string | null;
  profileName: string | null;
  /** True until the person's first message: replies need its address. */
  waitingFirstMessage: boolean;
  /** The last poll's failure class: `auth` asks for a new key. Null when well. */
  failure: string | null;
  confirmedAt: string | null;
  lastSeenAt: string | null;
  pinSet: boolean;
  /** Who answers in that chat: null for the workspace's right hand, else the agent it was made for. */
  agent: { id: string; name: string; handle: string } | null;
}

export interface WhatsAppStatus {
  on: boolean;
  /** The right hand's chat, as before agents could each have one; the first chat when only agents have one. */
  link: WhatsAppLinkView | null;
  /** Every chat of the account, the right hand's first, then the agents' by when they were linked. */
  links: WhatsAppLinkView[];
  max: number;
}

/** What the apps read: whether this server offers WhatsApp, and the account's chats there. */
export async function whatsappStatus(db: Database, userId: string): Promise<WhatsAppStatus> {
  if (!whatsappOn()) return { on: false, link: null, links: [], max: WHATSAPP_MAX_AGENTS };
  const rows = await db
    .select({
      link: surfaceLinks,
      key: whatsappAgentKeys,
      orgName: organizations.name,
      agent: { id: agents.id, name: agents.name, handle: agents.handle },
    })
    .from(surfaceLinks)
    .innerJoin(whatsappAgentKeys, eq(whatsappAgentKeys.linkId, surfaceLinks.id))
    .leftJoin(organizations, eq(organizations.id, surfaceLinks.orgId))
    .leftJoin(agents, eq(agents.id, surfaceLinks.agentId))
    .where(
      and(
        eq(surfaceLinks.userId, userId),
        eq(surfaceLinks.surface, WHATSAPP_SURFACE.id),
        eq(surfaceLinks.status, "active"),
      ),
    )
    .orderBy(sql`${surfaceLinks.agentId} is not null`, asc(surfaceLinks.confirmedAt), asc(surfaceLinks.id));
  const links = rows.map(
    (row): WhatsAppLinkView => ({
      id: row.link.id,
      orgId: row.link.orgId,
      orgName: row.link.orgId ? row.orgName : null,
      keyHint: row.key.keyHint,
      display: row.link.display,
      profileName: row.link.profileName,
      waitingFirstMessage: row.key.creatorId === null,
      failure: row.key.lastFailure,
      confirmedAt: row.link.confirmedAt?.toISOString() ?? null,
      lastSeenAt: row.link.lastSeenAt?.toISOString() ?? null,
      pinSet: row.link.pinHash !== null,
      agent: row.link.agentId && row.agent ? row.agent : null,
    }),
  );
  return { on: true, link: links[0] ?? null, links, max: WHATSAPP_MAX_AGENTS };
}

/**
 * Links the key the person pasted, answering in `orgId` as `agentId` (the right hand when null): WhatsApp is asked once
 * that the key works (which also finds where its updates start, so nothing sent before is replayed), then it replaces
 * the account's earlier WhatsApp link for that same agent, and the same key's link for another one. Up to
 * `WHATSAPP_MAX_AGENTS` chats, as WhatsApp allows. Pasting it in the signed-in app is the confirmation: only the
 * agent's maker sees its key, and only they can write to it. Refusals: `whatsapp.key_shape`, `whatsapp.key_refused`,
 * `whatsapp.key_in_use`, `whatsapp.unreachable`, `whatsapp.too_many`, `surface.taken`, `surface.no_assistant`.
 */
export async function linkWhatsApp(
  deps: WhatsAppDeps,
  userId: string,
  orgId: string,
  pasted: string,
  wanted: string | null = null,
): Promise<WhatsAppLinkView> {
  if (!whatsappOn()) throw new NotFoundError("WhatsApp is off on this server", "surface.off");
  const key = pasted.trim();
  if (!KEY_SHAPE.test(key))
    throw new ValidationError("That doesn't look like a WhatsApp agent key", "whatsapp.key_shape");
  if (!(await getMembership(deps.db, userId, orgId))) throw new ForbiddenError();
  // The right hand's own id names its chat as no agent does: it is the chat every link had before.
  const rightHand = await surfaceAgentFor(deps.db, orgId, userId, null);
  const agentId = wanted && wanted !== rightHand?.id ? wanted : null;
  if (!(await surfaceAgentFor(deps.db, orgId, userId, agentId))) {
    throw new ConflictError("This agent can't talk to you", "surface.no_assistant");
  }
  const head = await deps.whatsapp.updates(key, { offset: null, timeoutS: 0, limit: 1 }).catch((error: unknown) => {
    if (!(error instanceof WhatsAppAgentError)) throw error;
    if (error.failure === "auth") throw new ValidationError("WhatsApp didn't accept this key", "whatsapp.key_refused");
    if (error.failure === "conflict") {
      throw new ConflictError("Another app is reading this WhatsApp agent", "whatsapp.key_in_use");
    }
    if (error.failure === "rate_limited") {
      throw new TooManyError("WhatsApp asks to wait a minute", "rate_limited", { retryIn: error.retryAfterS ?? 60 });
    }
    throw new ConflictError("WhatsApp didn't answer. Try again in a minute.", "whatsapp.unreachable");
  });
  const externalId = whatsappExternalId(key);
  const wrapper = deps.keyWrappers[0];
  if (!wrapper) throw new Error("no key wrapper");
  const linked = deps.db.transaction(async (tx) => {
    const [taken] = await tx
      .select({ userId: surfaceLinks.userId })
      .from(surfaceLinks)
      .where(
        and(
          eq(surfaceLinks.surface, WHATSAPP_SURFACE.id),
          eq(surfaceLinks.externalId, externalId),
          eq(surfaceLinks.status, "active"),
        ),
      );
    if (taken && taken.userId !== userId) {
      throw new ConflictError("This WhatsApp agent is linked to another account", "surface.taken");
    }
    // The account's earlier chat for this agent, and this key's chat for another one, with their keys (cascade).
    const replaced = await tx
      .delete(surfaceLinks)
      .where(
        and(
          eq(surfaceLinks.userId, userId),
          eq(surfaceLinks.surface, WHATSAPP_SURFACE.id),
          sql`(${agentId ? sql`${surfaceLinks.agentId} = ${agentId}` : isNull(surfaceLinks.agentId)} or ${surfaceLinks.externalId} = ${externalId})`,
        ),
      )
      .returning();
    const [kept] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(surfaceLinks)
      .where(and(eq(surfaceLinks.userId, userId), eq(surfaceLinks.surface, WHATSAPP_SURFACE.id)));
    if ((kept?.n ?? 0) >= WHATSAPP_MAX_AGENTS) {
      throw new ConflictError(`WhatsApp takes ${WHATSAPP_MAX_AGENTS} agents at most`, "whatsapp.too_many", {
        max: WHATSAPP_MAX_AGENTS,
      });
    }
    // The same key pasted again keeps the person's PIN (ADR 0226), as a moved bridge link does; a new chat takes the
    // PIN of their other WhatsApp chats, since they keep one PIN there.
    const [sibling] = await tx
      .select()
      .from(surfaceLinks)
      .where(
        and(
          eq(surfaceLinks.userId, userId),
          eq(surfaceLinks.surface, WHATSAPP_SURFACE.id),
          eq(surfaceLinks.status, "active"),
          sql`${surfaceLinks.pinHash} is not null`,
        ),
      )
      .limit(1);
    const same = replaced.find((old) => old.externalId === externalId) ?? sibling;
    const now = new Date();
    const [link] = await tx
      .insert(surfaceLinks)
      .values({
        userId,
        surface: WHATSAPP_SURFACE.id,
        externalId,
        display: same?.display ?? null,
        profileName: same?.profileName ?? null,
        status: "active",
        orgId,
        confirmedAt: now,
        pinHash: same?.pinHash ?? null,
        pinLockedUntil: same?.pinLockedUntil ?? null,
        agentId,
      })
      .returning();
    if (!link) throw new Error("whatsapp link not written");
    const sealed = await sealSecret(wrapper, key, aadOf(link.id));
    await tx.insert(whatsappAgentKeys).values({
      linkId: link.id,
      orgId,
      userId,
      keyCiphertext: sealed.ciphertext,
      keyWrappedDataKey: sealed.wrappedDataKey,
      keyKekId: sealed.kekId,
      keyHint: key.slice(-4),
      nextOffset: head.nextOffset,
    });
    if (deps.publicUrl) await queueLinkedEmail(tx, deps.publicUrl, link);
    return { link, replaced };
  });
  const { link, replaced } = await linked.catch((error: unknown) => {
    if (isUniqueViolation(error)) {
      throw new ConflictError("This WhatsApp agent is linked to another account", "surface.taken");
    }
    throw error;
  });
  for (const old of replaced) {
    if (old.orgId) {
      await publishUserEvent(deps.pubsub, old.orgId, userId, {
        type: "surface_link.changed",
        linkId: old.id,
        status: "gone",
      });
    }
  }
  await publishUserEvent(deps.pubsub, orgId, userId, {
    type: "surface_link.changed",
    linkId: link.id,
    status: "active",
  });
  const view = (await whatsappStatus(deps.db, userId)).links.find((l) => l.id === link.id);
  if (!view) throw new NotFoundError("This link is gone", "surface.link_gone");
  return view;
}

type KeyRow = typeof whatsappAgentKeys.$inferSelect;

const openKey = (deps: Pick<WhatsAppDeps, "keyWrappers">, row: KeyRow) =>
  openSecret(
    deps.keyWrappers,
    { ciphertext: row.keyCiphertext, wrappedDataKey: row.keyWrappedDataKey, kekId: row.keyKekId },
    aadOf(row.linkId),
  );

/**
 * Takes the lease of up to `max` keys free to poll now (no other process holds them, not paused, past their gap).
 * One statement with `skip locked`, so two processes never take the same key.
 */
export async function claimWhatsAppKeys(db: Database, max: number, holdS: number, at = new Date()): Promise<KeyRow[]> {
  const until = new Date(at.getTime() + holdS * 1000 + LEASE_SLACK_MS);
  const free = sql`select ${whatsappAgentKeys.linkId} from ${whatsappAgentKeys}
    where (${whatsappAgentKeys.pollUntil} is null or ${whatsappAgentKeys.pollUntil} < ${at.toISOString()}::timestamptz)
      and (${whatsappAgentKeys.pausedUntil} is null or ${whatsappAgentKeys.pausedUntil} < ${at.toISOString()}::timestamptz)
    order by ${whatsappAgentKeys.pollUntil} asc nulls first
    limit ${max} for update skip locked`;
  return db
    .update(whatsappAgentKeys)
    .set({ pollUntil: until })
    .where(sql`${whatsappAgentKeys.linkId} in (${free})`)
    .returning();
}

/** The voice note's kind of audio: WhatsApp's own voice notes are Ogg Opus. */
const isVoice = (m: WhatsAppInbound) =>
  m.media?.kind === "audio" && (m.media.voice || /ogg|opus/i.test(m.media.mimeType ?? ""));

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "application/pdf": "pdf",
};

/** One received message as the surface's post, its file fetched; null for what Orbit doesn't carry (a reaction). */
async function postOf(
  deps: WhatsAppDeps,
  key: string,
  externalId: string,
  m: WhatsAppInbound,
): Promise<SurfacePost | null> {
  const base = {
    surfaceId: WHATSAPP_SURFACE.id,
    externalId,
    inboundId: m.id,
    text: m.text,
    forwarded: m.forwarded,
    // WhatsApp quotes its own ids, which name none of our messages.
    replyTo: null,
    files: [] as SurfacePost["files"],
    voice: null as SurfacePost["voice"],
  };
  if (!m.media) return m.text ? base : null;
  const got = await deps.whatsapp.download(key, m.media.id, INBOUND_MAX_BYTES);
  const type = m.media.mimeType?.split(";")[0]?.trim() || got.type;
  if (isVoice(m)) {
    const durationMs = oggOpusDurationMs(got.bytes);
    if (durationMs) return { ...base, voice: { type, bytes: got.bytes, durationMs } };
  }
  const name = m.media.filename ?? `${m.media.kind}.${EXTENSIONS[type] ?? "bin"}`;
  return { ...base, files: [{ name, type, bytes: got.bytes }] };
}

/**
 * One poll of one leased key: what arrived is posted in the person's DM with the right hand (each message read and
 * shown as being answered), then the cursor moves past it. A message Orbit refuses (a limit, a workspace left) is
 * skipped rather than read again forever. The lease ends with the poll, at least `WHATSAPP_POLL_GAP_MS` out.
 */
export async function pollWhatsAppKey(deps: WhatsAppDeps, row: KeyRow, holdS = WHATSAPP_POLL_HOLD_S): Promise<number> {
  const { db } = deps;
  const release = (set: Partial<KeyRow>) =>
    db
      .update(whatsappAgentKeys)
      .set({ pollUntil: new Date(Date.now() + WHATSAPP_POLL_GAP_MS), ...set })
      .where(eq(whatsappAgentKeys.linkId, row.linkId));
  const [link] = await db.select().from(surfaceLinks).where(eq(surfaceLinks.id, row.linkId));
  if (link?.status !== "active") return 0;
  let key: string;
  try {
    key = await openKey(deps, row);
  } catch (error) {
    deps.log?.warn("whatsapp key unreadable", { linkId: row.linkId, error: String(error) });
    await release({ pausedUntil: new Date(Date.now() + PAUSE_REFUSED_MS), lastFailure: "auth" });
    return 0;
  }
  let posted = 0;
  try {
    const got = await deps.whatsapp.updates(key, { offset: row.nextOffset, timeoutS: holdS });
    let creatorId = row.creatorId;
    for (const m of got.messages) {
      creatorId = m.from;
      // Read, and "typing…" while the right hand works: best effort, a status never holds a message back.
      await deps.whatsapp.status(key, { messageId: m.id, typing: true }).catch(() => null);
      try {
        const post = await postOf(deps, key, link.externalId, m);
        if (post) {
          await postFromSurface(deps, post);
          posted++;
        }
      } catch (error) {
        deps.log?.warn("whatsapp message skipped", {
          linkId: row.linkId,
          code: (error as { code?: unknown }).code ?? (error as Error).name,
        });
      }
    }
    if (got.contact && (got.contact.number || got.contact.name)) {
      await db
        .update(surfaceLinks)
        .set({ display: got.contact.number ?? link.display, profileName: got.contact.name ?? link.profileName })
        .where(eq(surfaceLinks.id, link.id));
    }
    await release({
      nextOffset: got.nextOffset ?? row.nextOffset,
      creatorId,
      failures: 0,
      lastFailure: null,
      pausedUntil: null,
    });
    return posted;
  } catch (error) {
    if (!(error instanceof WhatsAppAgentError)) {
      await release({ failures: row.failures + 1 });
      throw error;
    }
    const failures = row.failures + 1;
    const backoff = Math.min(15 * 60_000, 5_000 * 2 ** Math.min(failures, 8));
    const pause =
      error.failure === "auth"
        ? PAUSE_REFUSED_MS
        : error.failure === "conflict"
          ? PAUSE_CONFLICT_MS
          : error.failure === "rate_limited"
            ? (error.retryAfterS ?? 60) * 1000
            : backoff;
    await release({ failures, lastFailure: error.failure, pausedUntil: new Date(Date.now() + pause) });
    return posted;
  }
}

/** A file's WhatsApp kind by its type and size: an image too heavy for WhatsApp's images goes as a document. */
export function whatsappKindOf(contentType: string, size: number): WhatsAppMediaKind | null {
  const kind: WhatsAppMediaKind = /^image\/(jpeg|png)$/.test(contentType)
    ? "image"
    : /^video\/(mp4|3gpp)$/.test(contentType)
      ? "video"
      : /^audio\/(ogg|mpeg|mp4|aac|amr)/.test(contentType)
        ? "audio"
        : "document";
  if (size <= WHATSAPP_MEDIA_MAX[kind]) return kind;
  return size <= WHATSAPP_MEDIA_MAX.document ? "document" : null;
}

/** A delivery as WhatsApp text: the words in its marks, a question's choices numbered, a card's link to the app. */
export function whatsappTextOf(view: SurfaceDeliveryView): string {
  const parts: string[] = [];
  if (view.text.trim()) parts.push(toWhatsAppText(view.text));
  if (view.choices?.length) {
    const list = view.choices.map((c, i) => `${i + 1}. ${c}`).join("\n");
    // Without a card the list is answered here: a reply with one number picks it (`answers.ts`).
    const locale = isAppLocale(view.locale) ? view.locale : "en";
    parts.push(view.card ? list : `${list}\n\n${serverText(locale, "chat.body.surfacePickHint")}`);
  }
  if (view.card) {
    const locale = isAppLocale(view.locale) ? view.locale : "en";
    parts.push(serverText(locale, "chat.body.surfaceOpenInApp", { url: view.card.url }));
  }
  return parts.join("\n\n");
}

/**
 * Job `surface.push` for a WhatsApp delivery: its files, then its words in WhatsApp-sized pieces, to the person's
 * chat with their agent. Sent closes it and marks the DM read; a key WhatsApp refuses, or a chat that has never
 * written (no address yet), falls back to the in-app notification. A failure that sent nothing is thrown, so the job
 * tries again; one that may have sent something closes it as sent rather than risk saying it twice.
 */
export async function pushWhatsAppDelivery(
  deps: WhatsAppDeps,
  deliveryId: string,
): Promise<"sent" | "unsent" | "skipped"> {
  const found = await pushableDelivery({ db: deps.db, pubsub: deps.pubsub, artifacts: deps.artifacts }, deliveryId);
  if (!found || found.link.surface !== WHATSAPP_SURFACE.id) return "skipped";
  const { view, link } = found;
  const [row] = await deps.db.select().from(whatsappAgentKeys).where(eq(whatsappAgentKeys.linkId, link.id));
  const giveUp = async () => {
    await closePushed(deps, deliveryId, "unsent");
    return "unsent" as const;
  };
  if (!row?.creatorId || view.kind === "nudge") return giveUp();
  const key = await openKey(deps, row).catch(() => null);
  if (!key) return giveUp();
  const to = row.creatorId;
  let sentAny = false;
  try {
    for (const file of view.files) {
      const kind = whatsappKindOf(file.contentType, file.size);
      if (!kind) continue;
      const stored = await artifactFile(deps.artifacts, link.userId, view.orgId, file.id);
      const mediaId = await deps.whatsapp.upload(key, {
        bytes: new Uint8Array(stored.body),
        type: file.contentType,
        filename: file.name,
      });
      await deps.whatsapp.sendMedia(key, { to, kind, mediaId, filename: file.name });
      sentAny = true;
    }
    const text = whatsappTextOf(view);
    for (const piece of splitWhatsAppText(text)) {
      await deps.whatsapp.sendText(key, { to, text: piece });
      sentAny = true;
    }
  } catch (error) {
    if (error instanceof WhatsAppAgentError) {
      if (error.failure === "auth" || error.failure === "not_creator") {
        await deps.db
          .update(whatsappAgentKeys)
          .set({ lastFailure: error.failure })
          .where(eq(whatsappAgentKeys.linkId, link.id));
        return sentAny ? closeSent(deps, deliveryId) : giveUp();
      }
      if (sentAny || error.failure === "ambiguous") return closeSent(deps, deliveryId);
      if (error.failure === "rejected" || error.failure === "gone") return giveUp();
    }
    // Nothing went out: the job tries again, and the fallback still has it after five minutes.
    throw error;
  }
  return closeSent(deps, deliveryId);
}

async function closeSent(deps: WhatsAppDeps, deliveryId: string) {
  await closePushed(deps, deliveryId, "sent");
  return "sent" as const;
}

/**
 * Polls every WhatsApp key in this process: each `tick` takes the leases of keys free now and starts their polls
 * without waiting for them (a poll holds up to `holdS`). `stop` waits for the polls running.
 */
export function createWhatsAppPoller(deps: WhatsAppDeps, options: { holdS?: number; maxKeys?: number } = {}) {
  const holdS = options.holdS ?? WHATSAPP_POLL_HOLD_S;
  const maxKeys = options.maxKeys ?? 200;
  const running = new Set<Promise<unknown>>();
  let stopped = false;
  return {
    async tick(): Promise<number> {
      if (stopped || !whatsappOn()) return 0;
      const room = maxKeys - running.size;
      if (room <= 0) return 0;
      const rows = await claimWhatsAppKeys(deps.db, room, holdS);
      for (const row of rows) {
        const poll = pollWhatsAppKey(deps, row, holdS)
          .catch((error: unknown) =>
            deps.log?.warn("whatsapp poll failed", { linkId: row.linkId, error: String(error) }),
          )
          .finally(() => running.delete(poll));
        running.add(poll);
      }
      return rows.length;
    },
    async stop() {
      stopped = true;
      await Promise.allSettled([...running]);
    },
    get polling() {
      return running.size;
    },
  };
}
