import { and, eq, schema } from "@cyryx-orbit/db";
import { ForbiddenError, NotFoundError } from "../errors";
import { can, getMembership, requireActiveMembership } from "../organizations";
import { createWikiPage, type WikiDeps } from "../wiki";
import { type BrainDeps, type BrainNoteScope, brainChanged, dropEmptyTopics, topicsOfNotes } from "./notes";

const { brainNotes } = schema;

/*
 * The Handbook is the team's second brain (ADR 0310, addendum of 2026-12-09). A note kept for the team doesn't stay a
 * note: once organized it becomes a Handbook page in the Inbox folder, with its topics as tags, so every agent that
 * reads the Handbook finds it the way it finds any page, under the Handbook's own audiences. Notes kept for oneself stay
 * notes, which no agent reads; "Make it a page" turns one into a page the same way.
 */

/** The Handbook folder new team notes land in. */
export const HANDBOOK_INBOX = "Inbox";

/** Keeping something for the team writes the Handbook: who can't edit it keeps notes for themselves only. */
export async function requireHandbookWriter(db: BrainDeps["db"], userId: string, orgId: string) {
  const membership = await requireActiveMembership(db, userId, orgId);
  if (!can(membership, "edit_wiki")) {
    throw new ForbiddenError("Only who edits the Handbook keeps notes for the team", "brain.handbook_writer");
  }
  return membership;
}

export interface PublishedPage {
  slug: string;
  title: string;
}

/** A note's title as a page's: the Handbook keeps [ ] | # for links and tags, so a title drops them. */
const pageTitle = (title: string) =>
  title
    .replace(/[[\]|#]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);

/** A note's words as a page: its link first, then its text, then where it came from. */
function pageBody(note: typeof brainNotes.$inferSelect): string {
  const parts: string[] = [];
  if (note.url) parts.push(`<${note.url}>`);
  if (note.body) parts.push(note.body);
  return parts.join("\n\n");
}

/**
 * Turns a note into a Handbook page in `folder` (the Inbox by default), as its owner, and drops the note. Null when its
 * owner can't write the Handbook any more (the note stays where it was) or the note is gone.
 */
export async function publishNote(
  deps: BrainDeps & { wiki?: WikiDeps },
  orgId: string,
  noteId: string,
  folder = HANDBOOK_INBOX,
): Promise<PublishedPage | null> {
  const [note] = await deps.db
    .select()
    .from(brainNotes)
    .where(and(eq(brainNotes.orgId, orgId), eq(brainNotes.id, noteId)));
  if (!note) return null;
  const membership = await getMembership(deps.db, note.ownerUserId, orgId);
  if (!membership || !can(membership, "edit_wiki")) return null;
  const topics = (await topicsOfNotes(deps.db, [note.id])).get(note.id) ?? [];
  const source = note.source as { messageId?: string; channelId?: string };
  const page = await createWikiPage(
    deps.wiki ?? { db: deps.db, pubsub: deps.pubsub },
    { type: "person", userId: note.ownerUserId },
    orgId,
    {
      title: pageTitle(note.title) || pageTitle(note.url ?? "") || "Note",
      body: pageBody(note),
      folder,
      tags: topics.map((t) => t.name),
      source: source.messageId ? { type: "message", id: source.messageId, channelId: source.channelId } : null,
    },
    { allowDuplicate: true },
  );
  await deps.db.transaction(async (tx) => {
    await tx.delete(brainNotes).where(eq(brainNotes.id, note.id));
    await dropEmptyTopics(tx, orgId);
  });
  await brainChanged(deps.pubsub, orgId, note.scope as BrainNoteScope, note.ownerUserId);
  return { slug: page.slug, title: page.title };
}

/** "Make it a page": its owner turns one of their notes into a Handbook page now. */
export async function makePage(
  deps: BrainDeps & { wiki?: WikiDeps },
  userId: string,
  orgId: string,
  noteId: string,
  folder?: string,
): Promise<PublishedPage> {
  await requireHandbookWriter(deps.db, userId, orgId);
  const [note] = await deps.db
    .select({ owner: brainNotes.ownerUserId })
    .from(brainNotes)
    .where(and(eq(brainNotes.orgId, orgId), eq(brainNotes.id, noteId)));
  if (!note || note.owner !== userId) throw new NotFoundError("Note not found", "brain.note_not_found");
  const page = await publishNote(deps, orgId, noteId, folder?.trim() || HANDBOOK_INBOX);
  if (!page) throw new NotFoundError("Note not found", "brain.note_not_found");
  return page;
}
