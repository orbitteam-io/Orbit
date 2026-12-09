import { htmlToText } from "@cyryx-orbit/adapters";
import { and, desc, eq, inArray, schema } from "@cyryx-orbit/db";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { cutText } from "../format";
import { docxToMarkdown } from "../office/docx-html";
import { requireActiveMembership } from "../organizations";
import { enqueue } from "../outbox";
import { deleteWikiPages, importWikiPages, WIKI_IMPORT_MAX_NOTES, type WikiDeps } from "../wiki";
import { readZip } from "../zip";
import { requireHandbookWriter } from "./handbook";
import {
  BRAIN_BODY_MAX,
  BRAIN_ORGANIZE_JOB,
  type BrainDeps,
  type BrainNoteScope,
  brainChanged,
  dropEmptyTopics,
  insertNote,
  titleOf,
} from "./notes";
import { linkTopics, ownTopicsOf } from "./organize";

const { brainImports, brainNotes } = schema;

/*
 * Bringing notes from another app (ADR 0310 §7): a Notion export, an Obsidian vault, Google Docs (downloaded as Word
 * or HTML, or a Google Takeout), or loose Markdown, text, HTML and Word files, each alone or in a .zip. Every file
 * becomes a note of the person's brain or the team's. Its #tags, [[links]] and folder become topics at once, with no
 * AI; the newest notes are also organized by the AI, the rest stay as they came, so an import never spends a plan.
 * Deleting the import deletes its notes.
 */

export const BRAIN_IMPORT_SOURCES = ["notion", "obsidian", "google_docs", "files"] as const;
export type BrainImportSource = (typeof BRAIN_IMPORT_SOURCES)[number];
/** Notes one import brings at most. */
export const BRAIN_IMPORT_MAX_NOTES = 2_000;
/** What an import's files may hold, unpacked. */
export const BRAIN_IMPORT_MAX_BYTES = 120 * 1024 * 1024;
/** What the AI organizes of one import: its newest notes. */
const ORGANIZED_ON_IMPORT = 30;
const ZIP_LIMITS = { maxFiles: 10_000, maxBytes: BRAIN_IMPORT_MAX_BYTES };

export interface ImportFile {
  name: string;
  bytes: Uint8Array;
}

export interface ParsedNote {
  title: string;
  body: string;
  path: string;
  topics: string[];
}

const decoder = new TextDecoder("utf-8", { fatal: false });
const extOf = (path: string) => (path.match(/\.([a-z0-9]+)$/i)?.[1] ?? "").toLowerCase();
const baseOf = (path: string) => path.split("/").pop() ?? path;

/** Paths an export carries that are no notes: app settings, trash, macOS forks. */
const skipped = (path: string) =>
  /(^|\/)(\.obsidian|\.trash|\.git|__MACOSX|node_modules)(\/|$)/.test(path) || baseOf(path).startsWith(".");

/** A Notion file name ends in its page id: "Plan 2026 1a2b…(32 hex).md" is "Plan 2026". */
export const notionName = (name: string) =>
  name
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/\s+[0-9a-f]{32}$/i, "")
    .trim();

/** YAML front matter off a Markdown note, with the tags it lists. */
export function frontMatter(text: string): { body: string; tags: string[]; title: string | null } {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { body: text, tags: [], title: null };
  const yaml = m[1] ?? "";
  const tags: string[] = [];
  const inline = yaml.match(/^tags:\s*\[([^\]]*)\]/m);
  if (inline) tags.push(...(inline[1] ?? "").split(","));
  const listed = yaml.match(/^tags:\s*\r?\n((?:\s*-\s*.+\r?\n?)+)/m);
  if (listed) tags.push(...(listed[1] ?? "").split(/\r?\n/).map((l) => l.replace(/^\s*-\s*/, "")));
  const single = yaml.match(/^tags:\s*([^\s[].*)$/m);
  if (single && !listed) tags.push(...(single[1] ?? "").split(/[,\s]+/));
  const title = yaml.match(/^title:\s*["']?(.+?)["']?\s*$/m)?.[1] ?? null;
  return {
    body: text.slice(m[0].length),
    tags: tags.map((t) => t.trim().replace(/^["'#]|["']$/g, "")).filter((t) => t.length > 1),
    title,
  };
}

/** One file as a note, or null when it is no note (a picture, a table, an empty page). */
export async function parseNoteFile(path: string, bytes: Uint8Array): Promise<ParsedNote | null> {
  const ext = extOf(path);
  const name = notionName(baseOf(path));
  let body: string;
  let title: string | null = null;
  let tags: string[] = [];
  if (ext === "md" || ext === "markdown" || ext === "txt") {
    const front = frontMatter(decoder.decode(bytes));
    body = front.body;
    tags = front.tags;
    title = front.title;
  } else if (ext === "html" || ext === "htm") {
    const html = decoder.decode(bytes);
    title = html.match(/<title[^>]*>([^<]{1,200})<\/title>/i)?.[1]?.trim() ?? null;
    body = htmlToText(html);
  } else if (ext === "docx") {
    body = await docxToMarkdown(bytes).catch(() => "");
  } else {
    return null;
  }
  body = body.replace(/\r\n/g, "\n").trim();
  if (!body) return null;
  const folders = path.split("/").slice(0, -1).map(notionName).filter(Boolean);
  // The note's own folder names what it belongs to; the export's root folder names the export, not the note.
  const folder = folders.length > 1 ? folders[folders.length - 1] : undefined;
  return {
    title: cutText(title || name || titleOf(body), 200),
    body: cutText(body, BRAIN_BODY_MAX),
    path,
    topics: [...new Set([...tags, ...ownTopicsOf(body), ...(folder ? [folder] : [])])].slice(0, 8),
  };
}

/** Every note in what the person picked: files, and the files inside zips (one zip deep inside another). */
export async function parseImport(files: ImportFile[]): Promise<{ notes: ParsedNote[]; skipped: number }> {
  const notes: ParsedNote[] = [];
  let skippedCount = 0;
  let total = 0;
  const visit = async (path: string, bytes: Uint8Array, depth: number) => {
    if (skipped(path)) return;
    if (extOf(path) === "zip") {
      if (depth > 1) {
        skippedCount++;
        return;
      }
      let entries: { path: string; data: Uint8Array }[];
      try {
        entries = readZip(bytes, ZIP_LIMITS, skipped);
      } catch (error) {
        if (error instanceof ValidationError) throw new ValidationError(error.message, "brain.import_too_large");
        throw new ValidationError("This .zip can't be opened", "brain.import_bad_zip");
      }
      for (const e of entries) if (!e.path.endsWith("/")) await visit(e.path, e.data, depth + 1);
      return;
    }
    total += bytes.length;
    if (total > BRAIN_IMPORT_MAX_BYTES) {
      throw new ValidationError("The import is too large", "brain.import_too_large", { max: BRAIN_IMPORT_MAX_BYTES });
    }
    if (notes.length >= BRAIN_IMPORT_MAX_NOTES) {
      skippedCount++;
      return;
    }
    const note = await parseNoteFile(path, bytes);
    if (note) notes.push(note);
    else skippedCount++;
  };
  for (const f of files) await visit(f.name.replace(/\\/g, "/"), f.bytes, 0);
  return { notes, skipped: skippedCount };
}

export interface BrainImportView {
  id: string;
  source: BrainImportSource;
  name: string;
  scope: BrainNoteScope;
  notes: number;
  skipped: number;
  createdAt: string;
}

const importView = (row: typeof brainImports.$inferSelect): BrainImportView => ({
  id: row.id,
  source: row.source as BrainImportSource,
  name: row.name,
  scope: row.scope as BrainNoteScope,
  notes: row.notes,
  skipped: row.skipped,
  createdAt: row.createdAt.toISOString(),
});

export async function importNotes(
  deps: BrainDeps & { wiki?: WikiDeps },
  userId: string,
  orgId: string,
  input: { source: BrainImportSource; name: string; scope: BrainNoteScope; files: ImportFile[] },
): Promise<BrainImportView> {
  await requireActiveMembership(deps.db, userId, orgId);
  if (input.scope === "team") await requireHandbookWriter(deps.db, userId, orgId);
  if (input.files.length === 0) throw new ValidationError("Pick files to import", "brain.import_empty");
  const parsed = await parseImport(input.files);
  if (parsed.notes.length === 0) throw new ValidationError("No notes were found in these files", "brain.import_empty");
  if (input.scope === "team") return importToHandbook(deps, userId, orgId, input, parsed);
  const row = await deps.db.transaction(async (tx) => {
    const [made] = await tx
      .insert(brainImports)
      .values({
        orgId,
        userId,
        source: input.source,
        name: cutText(input.name.trim() || input.source, 200),
        scope: input.scope,
        notes: parsed.notes.length,
        skipped: parsed.skipped,
      })
      .returning();
    if (!made) throw new Error("import not written");
    const ids: string[] = [];
    for (const note of parsed.notes) {
      const written = await insertNote(
        tx,
        orgId,
        userId,
        {
          scope: input.scope,
          kind: "import",
          via: "import",
          title: note.title,
          body: note.body,
          source: { path: cutText(note.path, 500) },
          importId: made.id,
        },
        { organize: false },
      );
      ids.push(written.id);
      if (note.topics.length) {
        await linkTopics(
          tx,
          { id: written.id, orgId, scope: input.scope, ownerUserId: userId },
          note.topics.map((name) => ({ name, kind: "topic" as const })),
        );
      }
    }
    // The newest notes go to the AI; the rest stay with the topics they came with.
    const organized = ids.slice(-ORGANIZED_ON_IMPORT);
    const left = ids.slice(0, -ORGANIZED_ON_IMPORT);
    if (left.length) await tx.update(brainNotes).set({ organizeSkipped: "import" }).where(inArray(brainNotes.id, left));
    for (const noteId of organized) await enqueue(tx, { orgId, kind: BRAIN_ORGANIZE_JOB, payload: { noteId } });
    return made;
  });
  await brainChanged(deps.pubsub, orgId, input.scope, userId);
  return importView(row);
}

/**
 * An import for the team lands in the Handbook (ADR 0310, addendum of 2026-12-09): each note a page under a folder
 * named for the import, its own folders kept below it, its #tags as the page's tags. The import's row keeps the count
 * and is the handle that deletes its pages together.
 */
async function importToHandbook(
  deps: BrainDeps & { wiki?: WikiDeps },
  userId: string,
  orgId: string,
  input: { source: BrainImportSource; name: string },
  parsed: { notes: ParsedNote[]; skipped: number },
): Promise<BrainImportView> {
  const name = cutText(input.name.trim() || HANDBOOK_SOURCE_NAME[input.source], 200);
  const [made] = await deps.db
    .insert(brainImports)
    .values({ orgId, userId, source: input.source, name, scope: "team", notes: 0, skipped: parsed.skipped })
    .returning();
  if (!made) throw new Error("import not written");
  const wiki = deps.wiki ?? { db: deps.db, pubsub: deps.pubsub };
  let pages = 0;
  let failed = 0;
  for (let i = 0; i < parsed.notes.length; i += WIKI_IMPORT_MAX_NOTES) {
    const batch = parsed.notes.slice(i, i + WIKI_IMPORT_MAX_NOTES);
    const done = await importWikiPages(wiki, userId, orgId, {
      source: { type: input.source, name },
      notes: batch.map((n) => ({
        title: n.title,
        folder: n.path.split("/").slice(0, -1).map(notionName).join("/"),
        body: n.body,
        tags: n.topics,
      })),
      folder: name,
      onConflict: "keep_both",
      importId: made.id,
    });
    pages += done.created.length;
    failed += done.failed.length + done.skipped.length;
  }
  const [row] = await deps.db
    .update(brainImports)
    .set({ notes: pages, skipped: parsed.skipped + failed })
    .where(eq(brainImports.id, made.id))
    .returning();
  return importView(row ?? made);
}

/** An import's folder name in the Handbook when it has no name of its own. */
const HANDBOOK_SOURCE_NAME: Record<BrainImportSource, string> = {
  notion: "Notion",
  obsidian: "Obsidian",
  google_docs: "Google Docs",
  files: "Files",
};

export async function listImports(deps: BrainDeps, userId: string, orgId: string): Promise<BrainImportView[]> {
  await requireActiveMembership(deps.db, userId, orgId);
  const rows = await deps.db
    .select()
    .from(brainImports)
    .where(and(eq(brainImports.orgId, orgId), eq(brainImports.userId, userId)))
    .orderBy(desc(brainImports.createdAt));
  return rows.map(importView);
}

/** Deletes an import and every note it brought (only who imported it). */
export async function deleteImport(
  deps: BrainDeps & { wiki?: WikiDeps },
  userId: string,
  orgId: string,
  importId: string,
): Promise<void> {
  await requireActiveMembership(deps.db, userId, orgId);
  const [row] = await deps.db
    .select()
    .from(brainImports)
    .where(and(eq(brainImports.orgId, orgId), eq(brainImports.id, importId)));
  if (!row) throw new NotFoundError("Import not found", "brain.import_not_found");
  if (row.userId !== userId) throw new ForbiddenError("Only who imported it deletes it", "brain.not_yours");
  if (row.scope === "team") {
    // Its pages go to the Handbook's trash together, where they can be brought back for a while.
    await deleteWikiPages(deps.wiki ?? { db: deps.db, pubsub: deps.pubsub }, userId, orgId, { importId });
    await deps.db.delete(brainImports).where(eq(brainImports.id, importId));
    return;
  }
  await deps.db.transaction(async (tx) => {
    await tx.delete(brainNotes).where(and(eq(brainNotes.orgId, orgId), eq(brainNotes.importId, importId)));
    await tx.delete(brainImports).where(eq(brainImports.id, importId));
    await dropEmptyTopics(tx, orgId);
  });
  await brainChanged(deps.pubsub, orgId, row.scope as BrainNoteScope, userId);
}
