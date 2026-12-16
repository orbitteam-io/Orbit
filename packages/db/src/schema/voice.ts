import {
  bigint,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { agents } from "./agents";
import { users } from "./auth";
import { channels } from "./chat";
import { organizations } from "./tenancy";

/**
 * A voice message's recording (ADR 0100), on the workspace's storage but outside the Drive: it belongs to its message.
 * `pending`: stored, waiting for its words. `sent`: the message went out. `dropped`: nothing was said, or the channel
 * can't take it. Rows stay after the recording is gone (`audioDeletedAt`): they are what fair use counts.
 */
export const voiceClips = pgTable(
  "voice_clips",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    channelId: uuid()
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    threadId: uuid(),
    /** Who spoke. */
    userId: text().references(() => users.id, { onDelete: "set null" }),
    /** The app's id for this send: a resend after a lost answer finds the same clip. */
    clientId: text().notNull(),
    replyTo: uuid(),
    /** Null: platform storage, as on `artifact_versions`. */
    storageConfigId: uuid(),
    blobKey: text().notNull(),
    contentType: text().notNull(),
    size: integer().notNull(),
    durationMs: integer().notNull(),
    /** The wave the player draws, from 0 to 1. */
    peaks: jsonb().$type<number[]>().notNull(),
    /** The language the person's app is in (`pt`, `en`). */
    language: text(),
    /** What the person typed beside the take: posted above the words, in the same message. */
    text: text(),
    /** Files (artifact ids) sent with the take, checked as a typed message's when it arrived. */
    attachments: jsonb().$type<string[]>(),
    /** Where the take came from when not an app (an outside chat surface, ADR 0187): the message's `meta.via`. */
    via: jsonb().$type<Record<string, unknown>>(),
    status: text().$type<"pending" | "sent" | "dropped">().notNull().default("pending"),
    messageId: uuid(),
    /** Which engine made the words, and what they cost us. Never shown. */
    engine: text(),
    costNanoUsd: bigint({ mode: "number" }).notNull().default(0),
    /** When the recording left storage: past retention, or nothing to keep. The row and the message's words stay. */
    audioDeletedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex().on(t.orgId, t.userId, t.clientId),
    index().on(t.orgId, t.createdAt),
    index().on(t.userId, t.createdAt),
    index().on(t.createdAt),
  ],
);

/** A private call record in the caller's conversation, never a channel message or model context. */
export const orbiCalls = pgTable(
  "orbi_calls",
  {
    id: uuid().primaryKey(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    channelId: uuid().notNull(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    participants: jsonb().$type<{ agentId: string; name: string; target?: string }[]>().notNull(),
    startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastActiveAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique().on(t.orgId, t.id),
    foreignKey({ columns: [t.orgId, t.channelId], foreignColumns: [channels.orgId, channels.id] }).onDelete("cascade"),
    index().on(t.orgId, t.userId, t.channelId, t.startedAt),
    index().on(t.channelId),
    index().on(t.userId),
  ],
);

/** One user utterance can yield one answer per addressed Orbi. */
export const orbiCallTurns = pgTable(
  "orbi_call_turns",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    callId: uuid().notNull(),
    turnId: uuid().notNull(),
    agentId: uuid().notNull(),
    question: text().notNull(),
    answer: text(),
    status: text().$type<"pending" | "answered" | "interrupted">().notNull().default("pending"),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.orgId, t.callId], foreignColumns: [orbiCalls.orgId, orbiCalls.id] }).onDelete("cascade"),
    foreignKey({ columns: [t.orgId, t.agentId], foreignColumns: [agents.orgId, agents.id] }).onDelete("cascade"),
    uniqueIndex().on(t.callId, t.turnId, t.agentId),
    index().on(t.orgId, t.callId, t.createdAt),
    index().on(t.agentId),
  ],
);
