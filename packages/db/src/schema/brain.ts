import { sql } from "drizzle-orm";
import {
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { organizations } from "./tenancy";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

/*
 * The Second Brain (docs/adr/0310-second-brain.md): what a person keeps for later, from anywhere, organized on its
 * own into topics, people and projects, asked in words, and brought back in a daily and a weekly brief. A note is
 * personal (its owner alone, and the agents in their own DM) or the team's (every member of the workspace).
 */

/** Where a note came from, as the apps name it. */
export interface BrainNoteSource {
  /** A message saved from a conversation, or the message an agent saved it from. */
  messageId?: string;
  channelId?: string;
  /** A file of the workspace's Drive. */
  artifactId?: string;
  /** The agent that saved it for the person (`brain_save`). */
  agentId?: string;
  /** An imported note: its path inside the export. */
  path?: string;
}

export const brainNotes = pgTable(
  "brain_notes",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** Who kept it: the only reader of a personal note. */
    ownerUserId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** `personal` or `team`. */
    scope: text().notNull(),
    /** `note`, `link`, `message`, `file`, `voice`, `email` or `import`. */
    kind: text().notNull(),
    /** Where it was captured: `app`, `chat`, `agent`, `extension`, `phone` or `import`. */
    via: text().notNull(),
    title: text().notNull().default(""),
    body: text().notNull().default(""),
    url: text(),
    /** One line about the note, written when it is organized. */
    summary: text().notNull().default(""),
    source: jsonb().$type<BrainNoteSource>().notNull().default({}),
    importId: uuid(),
    /** Organized (summary and topics) at; null: not yet. */
    organizedAt: timestamp({ withTimezone: true }),
    /** `none`: nothing could organize it (no AI then); null otherwise. */
    organizeSkipped: text(),
    /** Last shown in a brief, so the next one brings back another. */
    resurfacedAt: timestamp({ withTimezone: true }),
    tsv: tsvector().generatedAlwaysAs(
      sql`to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(summary, '') || ' ' || coalesce(body, ''))`,
    ),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index().on(t.orgId, t.ownerUserId, t.createdAt),
    index().on(t.orgId, t.scope, t.createdAt),
    index().on(t.importId),
    index("brain_notes_tsv_idx").using("gin", t.tsv),
  ],
);

/**
 * A topic, a person or a project the notes are about: made when a note is organized, in the note's own brain (the
 * owner's personal one, or the team's: `ownerKey` is the owner's id or "").
 */
export const brainTopics = pgTable(
  "brain_topics",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    scope: text().notNull(),
    /** The owner of a personal topic; "" for the team's. */
    ownerKey: text().notNull().default(""),
    /** `topic`, `person` or `project`. */
    kind: text().notNull(),
    name: text().notNull(),
    /** The name folded (lower case, no accents, single spaces), so "Acme" and "acme" are one topic. */
    key: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("brain_topics_key").on(t.orgId, t.scope, t.ownerKey, t.kind, t.key)],
);

/** A note's topics; a topic's notes are its backlinks. */
export const brainNoteTopics = pgTable(
  "brain_note_topics",
  {
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    noteId: uuid()
      .notNull()
      .references(() => brainNotes.id, { onDelete: "cascade" }),
    topicId: uuid()
      .notNull()
      .references(() => brainTopics.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.noteId, t.topicId] }), index().on(t.topicId)],
);

/** A line of a brief: its words and the notes it speaks of. */
export interface BrainBriefLine {
  text: string;
  noteIds: string[];
  /** Handbook pages the line speaks of, as they were named when it was written (ADR 0310, addendum of 2026-12-09). */
  pages?: { slug: string; title: string }[];
  /** `new` (kept in the period), `back` (an older note brought back) or `next` (something to do). */
  kind: "new" | "back" | "next";
}

/** A person's daily or weekly brief, written once per period. */
export const brainBriefs = pgTable(
  "brain_briefs",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** `day` or `week`. */
    period: text().notNull(),
    /** The period's first day, in the person's time zone. */
    day: date().notNull(),
    lines: jsonb().$type<BrainBriefLine[]>().notNull().default([]),
    /** `ai` (written by the AI) or `plain` (counted without it). */
    via: text().notNull().default("plain"),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("brain_briefs_period").on(t.orgId, t.userId, t.period, t.day)],
);

/** One import of notes from another app: deleting it deletes the notes it brought. */
export const brainImports = pgTable(
  "brain_imports",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** `notion`, `obsidian`, `google_docs` or `files`. */
    source: text().notNull(),
    /** The file or folder name the person picked. */
    name: text().notNull(),
    scope: text().notNull(),
    notes: integer().notNull().default(0),
    skipped: integer().notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.orgId, t.userId)],
);
