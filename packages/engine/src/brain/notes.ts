import type { PubSub } from "@cyryx-orbit/adapters";
import { and, type Database, desc, type Executor, eq, inArray, lt, or, type SQL, schema, sql } from "@cyryx-orbit/db";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { publishOrgEvent, publishUserEvent } from "../events";
import { cutText } from "../format";
import { can, type Membership, requireActiveMembership } from "../organizations";
import { enqueue } from "../outbox";

import { requireHandbookWriter } from "./handbook";

const { brainNotes, brainNoteTopics, brainTopics } = schema;

/*
 * The Second Brain's notes (ADR 0310). A person keeps a note from anywhere: typed in the Brain, a link, a message or a
 * file of a conversation, a page from their browser, something shared from their phone, a note an agent saved for them,
 * or an import. Personal notes are their owner's alone; team notes are every member's. Each new note is organized in
 * the background (`brain.organize`): a one-line summary and its topics, people and projects.
 */

export const BRAIN_SCOPES = ["personal", "team"] as const;
export type BrainNoteScope = (typeof BRAIN_SCOPES)[number];
export const BRAIN_NOTE_KINDS = ["note", "link", "message", "file", "voice", "email", "import"] as const;
export type BrainNoteKind = (typeof BRAIN_NOTE_KINDS)[number];
export const BRAIN_VIA = ["app", "chat", "agent", "extension", "phone", "import"] as const;
export type BrainVia = (typeof BRAIN_VIA)[number];
export const BRAIN_TOPIC_KINDS = ["topic", "person", "project"] as const;
export type BrainTopicKind = (typeof BRAIN_TOPIC_KINDS)[number];

export const BRAIN_TITLE_MAX = 200;
export const BRAIN_BODY_MAX = 50_000;
export const BRAIN_URL_MAX = 2_000;
/** Notes a list answers at once; older ones come with `before`. */
export const BRAIN_PAGE = 50;
/** The job that organizes one note. */
export const BRAIN_ORGANIZE_JOB = "brain.organize";

export interface BrainDeps {
  db: Database;
  pubsub?: PubSub;
  now?: () => Date;
}

export interface BrainTopicRef {
  id: string;
  kind: BrainTopicKind;
  name: string;
}

export interface BrainNoteView {
  id: string;
  scope: BrainNoteScope;
  kind: BrainNoteKind;
  via: BrainVia;
  title: string;
  /** The first 400 characters in a list; the whole note when read alone. */
  body: string;
  url: string | null;
  summary: string;
  topics: BrainTopicRef[];
  /** Organized: summary and topics written (or nothing could organize it). */
  organized: boolean;
  mine: boolean;
  canEdit: boolean;
  source: { messageId?: string; channelId?: string; artifactId?: string; agentId?: string; path?: string };
  importId: string | null;
  createdAt: string;
  updatedAt: string;
}

type NoteRow = typeof brainNotes.$inferSelect;

/** What a person may read: their own notes and the team's. */
export const seenNotesSql = (orgId: string, userId: string): SQL =>
  and(eq(brainNotes.orgId, orgId), or(eq(brainNotes.scope, "team"), eq(brainNotes.ownerUserId, userId))) as SQL;

/** The brain a topic lives in, for a note's scope and owner. */
export const ownerKeyOf = (scope: BrainNoteScope, ownerUserId: string) => (scope === "team" ? "" : ownerUserId);

/** What a person may read of topics: their own personal ones and the team's. */
export const seenTopicsSql = (orgId: string, userId: string): SQL =>
  and(
    eq(brainTopics.orgId, orgId),
    or(eq(brainTopics.scope, "team"), and(eq(brainTopics.scope, "personal"), eq(brainTopics.ownerKey, userId))),
  ) as SQL;

const mayEdit = (row: Pick<NoteRow, "ownerUserId" | "scope">, userId: string, membership: Membership) =>
  row.ownerUserId === userId || (row.scope === "team" && can(membership, "review_memory"));

/** A note's topics, by note. */
export async function topicsOfNotes(db: Executor, noteIds: string[]): Promise<Map<string, BrainTopicRef[]>> {
  const out = new Map<string, BrainTopicRef[]>();
  if (noteIds.length === 0) return out;
  const rows = await db
    .select({ noteId: brainNoteTopics.noteId, id: brainTopics.id, kind: brainTopics.kind, name: brainTopics.name })
    .from(brainNoteTopics)
    .innerJoin(brainTopics, eq(brainTopics.id, brainNoteTopics.topicId))
    .where(inArray(brainNoteTopics.noteId, noteIds))
    .orderBy(brainTopics.kind, brainTopics.name);
  for (const r of rows) {
    const list = out.get(r.noteId) ?? [];
    list.push({ id: r.id, kind: r.kind as BrainTopicKind, name: r.name });
    out.set(r.noteId, list);
  }
  return out;
}

export function noteView(
  row: NoteRow,
  topics: BrainTopicRef[],
  userId: string,
  membership: Membership,
  whole = false,
): BrainNoteView {
  return {
    id: row.id,
    scope: row.scope as BrainNoteScope,
    kind: row.kind as BrainNoteKind,
    via: row.via as BrainVia,
    title: row.title,
    body: whole ? row.body : cutText(row.body, 400),
    url: row.url,
    summary: row.summary,
    topics,
    organized: row.organizedAt !== null || row.organizeSkipped !== null,
    mine: row.ownerUserId === userId,
    canEdit: mayEdit(row, userId, membership),
    source: row.source ?? {},
    importId: row.importId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Tells whoever may read the note that the brain changed: its owner, or every member for a team note. */
export async function brainChanged(
  pubsub: PubSub | undefined,
  orgId: string,
  scope: BrainNoteScope,
  ownerUserId: string,
) {
  if (scope === "team") {
    await publishOrgEvent(pubsub, { type: "org.broadcast", orgId, event: { type: "brain.changed" } });
  } else {
    await publishUserEvent(pubsub, orgId, ownerUserId, { type: "brain.changed" });
  }
}

/** The first line of a text, as a title. */
export function titleOf(text: string): string {
  const line =
    text
      .split("\n")
      .map((l) =>
        l
          .replace(/^#+\s*/, "")
          .replace(/[*_`>]/g, "")
          .trim(),
      )
      .find(Boolean) ?? "";
  return cutText(line, 80);
}

/** An address as a note keeps it: http(s) only. */
export function cleanUrl(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return cutText(url.toString(), BRAIN_URL_MAX);
  } catch {
    return null;
  }
}

/** A text that is nothing but an address. */
export const onlyUrl = (text: string) => (/^\S+$/.test(text.trim()) ? cleanUrl(text) : null);

export interface CaptureInput {
  scope?: BrainNoteScope;
  kind?: BrainNoteKind;
  via: BrainVia;
  title?: string;
  body?: string;
  url?: string | null;
  source?: NoteRow["source"];
  importId?: string | null;
}

/** Writes one note (the caller checked who may), and queues it to be organized. */
export async function insertNote(
  db: Executor,
  orgId: string,
  ownerUserId: string,
  input: CaptureInput,
  options: { organize?: boolean } = {},
): Promise<NoteRow> {
  const body = cutText((input.body ?? "").trim(), BRAIN_BODY_MAX);
  const url = cleanUrl(input.url) ?? (input.kind === undefined || input.kind === "note" ? onlyUrl(body) : null);
  const text = url && body === url ? "" : body;
  if (!text && !url && !input.title?.trim()) throw new ValidationError("A note needs words or a link", "brain.empty");
  const kind: BrainNoteKind = input.kind ?? (url && !text ? "link" : "note");
  const title = cutText((input.title ?? "").trim(), BRAIN_TITLE_MAX) || titleOf(text) || (url ? hostOf(url) : "");
  const [row] = await db
    .insert(brainNotes)
    .values({
      orgId,
      ownerUserId,
      scope: input.scope ?? "personal",
      kind,
      via: input.via,
      title,
      body: text,
      url,
      source: input.source ?? {},
      importId: input.importId ?? null,
    })
    .returning();
  if (!row) throw new Error("note not written");
  if (options.organize !== false) {
    await enqueue(db, { orgId, kind: BRAIN_ORGANIZE_JOB, payload: { noteId: row.id } });
  }
  return row;
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** Keeps a note for a member: personal by default, or the team's. */
export async function captureNote(
  deps: BrainDeps,
  userId: string,
  orgId: string,
  input: CaptureInput,
): Promise<BrainNoteView> {
  const membership = await requireActiveMembership(deps.db, userId, orgId);
  if (input.scope === "team") await requireHandbookWriter(deps.db, userId, orgId);
  const row = await insertNote(deps.db, orgId, userId, input);
  await brainChanged(deps.pubsub, orgId, row.scope as BrainNoteScope, userId);
  return noteView(row, [], userId, membership, true);
}

export interface ListNotesInput {
  scope?: BrainNoteScope;
  topicId?: string;
  importId?: string;
  /** Words to find (all of them, in title, summary or body). */
  q?: string;
  /** Notes older than this one's time. */
  before?: string;
  limit?: number;
}

/** Words as Postgres finds them in any language (`simple`), each a prefix. */
export function wordsQuery(text: string): string | null {
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1)
    .slice(0, 12);
  return words.length ? words.map((w) => `${w}:*`).join(" & ") : null;
}

export async function listNotes(
  deps: BrainDeps,
  userId: string,
  orgId: string,
  input: ListNotesInput = {},
): Promise<{ notes: BrainNoteView[]; more: boolean }> {
  const membership = await requireActiveMembership(deps.db, userId, orgId);
  const limit = Math.min(Math.max(input.limit ?? BRAIN_PAGE, 1), 200);
  const where: SQL[] = [seenNotesSql(orgId, userId)];
  if (input.scope) where.push(eq(brainNotes.scope, input.scope));
  if (input.importId) where.push(eq(brainNotes.importId, input.importId));
  if (input.before) where.push(lt(brainNotes.createdAt, new Date(input.before)));
  if (input.topicId) {
    where.push(
      sql`${brainNotes.id} in (select ${brainNoteTopics.noteId} from ${brainNoteTopics} where ${brainNoteTopics.topicId} = ${input.topicId})`,
    );
  }
  const query = input.q ? wordsQuery(input.q) : null;
  if (input.q && !query) return { notes: [], more: false };
  if (query) where.push(sql`${brainNotes.tsv} @@ to_tsquery('simple', ${query})`);
  const rows = await deps.db
    .select()
    .from(brainNotes)
    .where(and(...where))
    .orderBy(desc(brainNotes.createdAt))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const topics = await topicsOfNotes(
    deps.db,
    page.map((r) => r.id),
  );
  return {
    notes: page.map((r) => noteView(r, topics.get(r.id) ?? [], userId, membership)),
    more: rows.length > limit,
  };
}

async function readableNote(db: Database, userId: string, orgId: string, noteId: string) {
  const [row] = await db
    .select()
    .from(brainNotes)
    .where(and(seenNotesSql(orgId, userId), eq(brainNotes.id, noteId)));
  if (!row) throw new NotFoundError("Note not found", "brain.note_not_found");
  return row;
}

export async function getNote(deps: BrainDeps, userId: string, orgId: string, noteId: string): Promise<BrainNoteView> {
  const membership = await requireActiveMembership(deps.db, userId, orgId);
  const row = await readableNote(deps.db, userId, orgId, noteId);
  const topics = await topicsOfNotes(deps.db, [row.id]);
  return noteView(row, topics.get(row.id) ?? [], userId, membership, true);
}

export interface UpdateNoteInput {
  title?: string;
  body?: string;
  url?: string | null;
  scope?: BrainNoteScope;
}

export async function updateNote(
  deps: BrainDeps,
  userId: string,
  orgId: string,
  noteId: string,
  patch: UpdateNoteInput,
): Promise<BrainNoteView> {
  const membership = await requireActiveMembership(deps.db, userId, orgId);
  const row = await readableNote(deps.db, userId, orgId, noteId);
  if (!mayEdit(row, userId, membership))
    throw new ForbiddenError("Only who kept this note edits it", "brain.not_yours");
  // Only its owner moves a note between their own brain and the team's.
  if (patch.scope && patch.scope !== row.scope && row.ownerUserId !== userId) {
    throw new ForbiddenError("Only who kept this note moves it", "brain.not_yours");
  }
  if (patch.scope === "team" && row.scope !== "team") await requireHandbookWriter(deps.db, userId, orgId);
  const body = patch.body === undefined ? row.body : cutText(patch.body.trim(), BRAIN_BODY_MAX);
  const url = patch.url === undefined ? row.url : cleanUrl(patch.url);
  const title = patch.title === undefined ? row.title : cutText(patch.title.trim(), BRAIN_TITLE_MAX);
  if (!body && !url && !title) throw new ValidationError("A note needs words or a link", "brain.empty");
  const scope = patch.scope ?? (row.scope as BrainNoteScope);
  const changedText = body !== row.body || url !== row.url || title !== row.title;
  const [next] = await deps.db.transaction(async (tx) => {
    // A note that changes brain leaves its old topics: they belong to the other brain.
    if (scope !== row.scope) await tx.delete(brainNoteTopics).where(eq(brainNoteTopics.noteId, row.id));
    const updated = await tx
      .update(brainNotes)
      .set({
        title,
        body,
        url,
        scope,
        updatedAt: new Date(),
        ...(changedText || scope !== row.scope ? { organizedAt: null, organizeSkipped: null } : {}),
      })
      .where(eq(brainNotes.id, row.id))
      .returning();
    if (changedText || scope !== row.scope) {
      await enqueue(tx, { orgId, kind: BRAIN_ORGANIZE_JOB, payload: { noteId: row.id } });
    }
    return updated;
  });
  if (!next) throw new NotFoundError("Note not found", "brain.note_not_found");
  await brainChanged(deps.pubsub, orgId, row.scope as BrainNoteScope, row.ownerUserId);
  if (scope !== row.scope) await brainChanged(deps.pubsub, orgId, scope, row.ownerUserId);
  const topics = await topicsOfNotes(deps.db, [row.id]);
  return noteView(next, topics.get(row.id) ?? [], userId, membership, true);
}

/** Deletes a note, and the topics no note keeps any more. */
export async function deleteNote(deps: BrainDeps, userId: string, orgId: string, noteId: string): Promise<void> {
  const membership = await requireActiveMembership(deps.db, userId, orgId);
  const row = await readableNote(deps.db, userId, orgId, noteId);
  if (!mayEdit(row, userId, membership))
    throw new ForbiddenError("Only who kept this note deletes it", "brain.not_yours");
  await deps.db.transaction(async (tx) => {
    await tx.delete(brainNotes).where(eq(brainNotes.id, row.id));
    await dropEmptyTopics(tx, orgId);
  });
  await brainChanged(deps.pubsub, orgId, row.scope as BrainNoteScope, row.ownerUserId);
}

/** Topics no note is about any more go. */
export async function dropEmptyTopics(db: Executor, orgId: string) {
  await db
    .delete(brainTopics)
    .where(
      and(
        eq(brainTopics.orgId, orgId),
        sql`not exists (select 1 from ${brainNoteTopics} where ${brainNoteTopics.topicId} = ${brainTopics.id})`,
      ),
    );
}

export interface BrainTopicView extends BrainTopicRef {
  scope: BrainNoteScope;
  notes: number;
}

/** Every topic, person and project the person sees, with how many notes are about each. */
export async function listTopics(deps: BrainDeps, userId: string, orgId: string): Promise<BrainTopicView[]> {
  await requireActiveMembership(deps.db, userId, orgId);
  const rows = await deps.db
    .select({
      id: brainTopics.id,
      kind: brainTopics.kind,
      name: brainTopics.name,
      scope: brainTopics.scope,
      notes: sql<number>`count(${brainNoteTopics.noteId})::int`,
    })
    .from(brainTopics)
    .leftJoin(brainNoteTopics, eq(brainNoteTopics.topicId, brainTopics.id))
    .where(seenTopicsSql(orgId, userId))
    .groupBy(brainTopics.id)
    .orderBy(desc(sql`count(${brainNoteTopics.noteId})`), brainTopics.name);
  return rows.map((r) => ({ ...r, kind: r.kind as BrainTopicKind, scope: r.scope as BrainNoteScope }));
}

export interface BrainGraph {
  topics: BrainTopicView[];
  /** Two topics that share notes, and how many. */
  links: { from: string; to: string; notes: number }[];
  /** Notes kept, in all. */
  notes: number;
}

/** The constellation: topics as stars, linked when notes speak of both (the strongest 400 links). */
export async function brainGraph(deps: BrainDeps, userId: string, orgId: string): Promise<BrainGraph> {
  const topics = await listTopics(deps, userId, orgId);
  const ids = topics.map((t) => t.id);
  const links = ids.length
    ? await deps.db.execute<{ from: string; to: string; notes: number }>(sql`
        select a.topic_id as "from", b.topic_id as "to", count(*)::int as notes
        from ${brainNoteTopics} a
        join ${brainNoteTopics} b on b.note_id = a.note_id and a.topic_id < b.topic_id
        where a.org_id = ${orgId}
          and a.topic_id in ${ids} and b.topic_id in ${ids}
        group by a.topic_id, b.topic_id
        order by notes desc
        limit 400`)
    : { rows: [] as { from: string; to: string; notes: number }[] };
  const [count] = await deps.db
    .select({ n: sql<number>`count(*)::int` })
    .from(brainNotes)
    .where(seenNotesSql(orgId, userId));
  return { topics, links: rowsOf(links), notes: count?.n ?? 0 };
}

/** `db.execute`'s rows, as PGlite and node-postgres each answer. */
export function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  return ((result as { rows?: T[] }).rows ?? []) as T[];
}

export interface BrainTopicDetail extends BrainTopicView {
  /** Topics that share notes with this one, strongest first. */
  related: (BrainTopicRef & { notes: number })[];
}

export async function getTopic(
  deps: BrainDeps,
  userId: string,
  orgId: string,
  topicId: string,
): Promise<BrainTopicDetail> {
  const graph = await brainGraph(deps, userId, orgId);
  const topic = graph.topics.find((t) => t.id === topicId);
  if (!topic) throw new NotFoundError("Topic not found", "brain.topic_not_found");
  const byId = new Map(graph.topics.map((t) => [t.id, t]));
  const related = graph.links
    .filter((l) => l.from === topicId || l.to === topicId)
    .map((l) => ({ other: byId.get(l.from === topicId ? l.to : l.from), notes: l.notes }))
    .filter((r): r is { other: BrainTopicView; notes: number } => !!r.other)
    .slice(0, 12)
    .map((r) => ({ id: r.other.id, kind: r.other.kind, name: r.other.name, notes: r.notes }));
  return { ...topic, related };
}
