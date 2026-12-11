import {
  askBrain,
  BRAIN_BODY_MAX,
  BRAIN_IMPORT_MAX_BYTES,
  BRAIN_IMPORT_SOURCES,
  BRAIN_NOTE_KINDS,
  BRAIN_PERIODS,
  BRAIN_QUESTION_MAX,
  BRAIN_SCOPES,
  BRAIN_TITLE_MAX,
  BRAIN_TOPIC_KINDS,
  BRAIN_URL_MAX,
  BRAIN_VIA,
  type BrainImportSource,
  type BrainNoteScope,
  brainGraph,
  captureMessage,
  captureNote,
  deleteImport,
  deleteNote,
  getBrief,
  getNote,
  getTopic,
  HANDBOOK_ANSWER_MAX,
  importNotes,
  listImports,
  listNotes,
  listTopics,
  MisconfiguredError,
  makePage,
  startHandbookWithKepler,
  updateNote,
  ValidationError,
} from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../../http/errors";
import { type AppDeps, body, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const tags = ["Brain"];

const NoteParams = OrgParams.extend({ noteId: z.uuid() });
const TopicParams = OrgParams.extend({ topicId: z.uuid() });
const ImportParams = OrgParams.extend({ importId: z.uuid() });

const Scope = z.enum(BRAIN_SCOPES);
const TopicRef = z.object({ id: z.string(), kind: z.enum(BRAIN_TOPIC_KINDS), name: z.string() });

const Note = z
  .object({
    id: z.string(),
    scope: Scope,
    kind: z.enum(BRAIN_NOTE_KINDS),
    via: z.enum(BRAIN_VIA),
    title: z.string(),
    body: z.string(),
    url: z.string().nullable(),
    summary: z.string(),
    topics: z.array(TopicRef),
    organized: z.boolean(),
    mine: z.boolean(),
    canEdit: z.boolean(),
    source: z.object({
      messageId: z.string().optional(),
      channelId: z.string().optional(),
      artifactId: z.string().optional(),
      agentId: z.string().optional(),
      path: z.string().optional(),
    }),
    importId: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi("BrainNote");

const Topic = TopicRef.extend({ scope: Scope, notes: z.number() }).openapi("BrainTopic");

const TopicDetail = Topic.extend({
  related: z.array(TopicRef.extend({ notes: z.number() })),
}).openapi("BrainTopicDetail");

const Graph = z
  .object({
    topics: z.array(Topic),
    links: z.array(z.object({ from: z.string(), to: z.string(), notes: z.number() })),
    notes: z.number(),
  })
  .openapi("BrainGraph");

const PageSource = z
  .object({ slug: z.string(), title: z.string(), folder: z.string(), excerpt: z.string(), updatedAt: z.string() })
  .openapi("BrainPageSource");

const Answer = z
  .object({
    answer: z.string().nullable(),
    pages: z.array(PageSource),
    sources: z.array(Note),
    used: z.array(z.number()),
    reason: z.enum(["no_ai", "busy", "nothing"]).nullable(),
  })
  .openapi("BrainAnswer");

const Brief = z
  .object({
    period: z.enum(BRAIN_PERIODS),
    day: z.string(),
    lines: z.array(
      z.object({
        text: z.string(),
        kind: z.enum(["new", "back", "next"]),
        notes: z.array(z.object({ id: z.string(), title: z.string() })),
        pages: z.array(z.object({ slug: z.string(), title: z.string() })),
      }),
    ),
    via: z.enum(["ai", "plain"]),
    createdAt: z.string(),
  })
  .openapi("BrainBrief");

const Import = z
  .object({
    id: z.string(),
    source: z.enum(BRAIN_IMPORT_SOURCES),
    name: z.string(),
    scope: Scope,
    notes: z.number(),
    skipped: z.number(),
    createdAt: z.string(),
  })
  .openapi("BrainImport");

const CaptureInput = z.object({
  scope: Scope.optional(),
  title: z.string().max(BRAIN_TITLE_MAX).optional(),
  body: z.string().max(BRAIN_BODY_MAX).optional(),
  url: z.string().max(BRAIN_URL_MAX).nullable().optional(),
  /** Where it was kept from: the app (default), the phone's share sheet. */
  via: z.enum(["app", "phone"]).optional(),
  /** A message of a conversation, kept with who said it and where. */
  message: z.object({ channelId: z.uuid(), messageId: z.uuid() }).optional(),
});

const PatchInput = z.object({
  title: z.string().max(BRAIN_TITLE_MAX).optional(),
  body: z.string().max(BRAIN_BODY_MAX).optional(),
  url: z.string().max(BRAIN_URL_MAX).nullable().optional(),
  scope: Scope.optional(),
});

/** What an import request may send: its files and the form around them. */
const IMPORT_REQUEST_MAX = BRAIN_IMPORT_MAX_BYTES + 1024 * 1024;

/** The Second Brain (ADR 0310): notes, topics, the constellation, asking, briefs and imports. */
export function brainRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  // The Handbook is where team notes and imports land (ADR 0310, addendum of 2026-12-09), searched like its own pages.
  const wiki = {
    db: deps.db,
    pubsub: deps.adapters.pubsub,
    search: {
      db: deps.db,
      search: deps.adapters.search,
      gateway: { embed: deps.extras?.embed ?? (async () => null) },
    },
  };
  const brainDeps = { db: deps.db, pubsub: deps.adapters.pubsub, wiki };
  const contextDeps = () => {
    const context = deps.extras?.context;
    if (!context) throw new MisconfiguredError("The AI isn't set up on this server", "brain.no_ai");
    return context;
  };

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/brain/notes",
      tags,
      security,
      summary: "Notes I see: mine and the team's, newest first",
      request: {
        params: OrgParams,
        query: z.object({
          scope: Scope.optional(),
          topicId: z.uuid().optional(),
          importId: z.uuid().optional(),
          q: z.string().max(200).optional(),
          before: z.iso.datetime().optional(),
          limit: z.coerce.number().int().min(1).max(200).optional(),
        }),
      },
      responses: { 200: json(z.object({ notes: z.array(Note), more: z.boolean() })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await listNotes(brainDeps, c.get("user").id, orgId, c.req.valid("query")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/brain/notes",
      tags,
      security,
      summary: "Keep a note, a link, or a message of a conversation",
      request: { params: OrgParams, body: body(CaptureInput) },
      responses: { 201: json(Note), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const input = c.req.valid("json");
      const userId = c.get("user").id;
      if (input.message) {
        const note = await captureMessage(brainDeps, userId, orgId, {
          ...input.message,
          scope: input.scope,
          note: input.body,
        });
        return c.json(note, 201);
      }
      const note = await captureNote(brainDeps, userId, orgId, {
        scope: input.scope,
        via: input.via ?? "app",
        title: input.title,
        body: input.body,
        url: input.url,
      });
      return c.json(note, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/brain/notes/{noteId}",
      tags,
      security,
      summary: "One note, whole",
      request: { params: NoteParams },
      responses: { 200: json(Note), ...errors },
    }),
    async (c) => {
      const { orgId, noteId } = c.req.valid("param");
      return c.json(await getNote(brainDeps, c.get("user").id, orgId, noteId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/brain/notes/{noteId}",
      tags,
      security,
      summary: "Edit a note, or move it between my brain and the team's",
      request: { params: NoteParams, body: body(PatchInput) },
      responses: { 200: json(Note), ...errors },
    }),
    async (c) => {
      const { orgId, noteId } = c.req.valid("param");
      return c.json(await updateNote(brainDeps, c.get("user").id, orgId, noteId, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/brain/notes/{noteId}",
      tags,
      security,
      summary: "Delete a note",
      request: { params: NoteParams },
      responses: { 204: { description: "Deleted" }, ...errors },
    }),
    async (c) => {
      const { orgId, noteId } = c.req.valid("param");
      await deleteNote(brainDeps, c.get("user").id, orgId, noteId);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/brain/topics",
      tags,
      security,
      summary: "Topics, people and projects my notes are about",
      request: { params: OrgParams },
      responses: { 200: json(z.object({ topics: z.array(Topic) })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json({ topics: await listTopics(brainDeps, c.get("user").id, orgId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/brain/topics/{topicId}",
      tags,
      security,
      summary: "A topic and the topics it is linked to",
      request: { params: TopicParams },
      responses: { 200: json(TopicDetail), ...errors },
    }),
    async (c) => {
      const { orgId, topicId } = c.req.valid("param");
      return c.json(await getTopic(brainDeps, c.get("user").id, orgId, topicId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/brain/graph",
      tags,
      security,
      summary: "The constellation: topics and the links between them",
      request: { params: OrgParams },
      responses: { 200: json(Graph), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await brainGraph(brainDeps, c.get("user").id, orgId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/brain/ask",
      tags,
      security,
      summary: "Ask: an answer from the Handbook and my notes, with its sources",
      request: {
        params: OrgParams,
        body: body(z.object({ question: z.string().min(1).max(BRAIN_QUESTION_MAX), scope: Scope.optional() })),
      },
      responses: { 200: json(Answer), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await askBrain({ ...contextDeps(), wiki }, c.get("user").id, orgId, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/brain/brief",
      tags,
      security,
      summary: "My brief for today or this week, written once per period",
      request: {
        params: OrgParams,
        query: z.object({ period: z.enum(BRAIN_PERIODS), language: z.string().max(40).optional() }),
      },
      responses: { 200: json(Brief), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await getBrief(contextDeps(), c.get("user").id, orgId, c.req.valid("query")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/brain/brief",
      tags,
      security,
      summary: "Write my brief again, with what I kept since",
      request: {
        params: OrgParams,
        body: body(z.object({ period: z.enum(BRAIN_PERIODS), language: z.string().max(40).optional() })),
      },
      responses: { 200: json(Brief), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const input = c.req.valid("json");
      return c.json(await getBrief(contextDeps(), c.get("user").id, orgId, { ...input, refresh: true }), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/brain/notes/{noteId}/page",
      tags,
      security,
      summary: "Make one of my notes a Handbook page (the note becomes the page)",
      request: { params: NoteParams, body: body(z.object({ folder: z.string().max(200).optional() })) },
      responses: { 201: json(z.object({ slug: z.string(), title: z.string() }).openapi("BrainPage")), ...errors },
    }),
    async (c) => {
      const { orgId, noteId } = c.req.valid("param");
      return c.json(await makePage(brainDeps, c.get("user").id, orgId, noteId, c.req.valid("json").folder), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/brain/handbook-start",
      tags,
      security,
      summary: "Build the Handbook with Kepler: my answers and the website go to Kepler, who drafts the first pages",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            answers: z.object({
              what: z.string().max(HANDBOOK_ANSWER_MAX).optional(),
              customers: z.string().max(HANDBOOK_ANSWER_MAX).optional(),
              work: z.string().max(HANDBOOK_ANSWER_MAX).optional(),
              tools: z.string().max(HANDBOOK_ANSWER_MAX).optional(),
              first: z.string().max(HANDBOOK_ANSWER_MAX).optional(),
            }),
            website: z.string().max(500).nullable().optional(),
          }),
        ),
      },
      responses: {
        201: json(z.object({ channelId: z.string(), agentId: z.string() }).openapi("HandbookStart")),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await startHandbookWithKepler(brainDeps, c.get("user").id, orgId, c.req.valid("json")), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/brain/imports",
      tags,
      security,
      summary: "What I imported",
      request: { params: OrgParams },
      responses: { 200: json(z.object({ imports: z.array(Import) })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json({ imports: await listImports(brainDeps, c.get("user").id, orgId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/brain/imports",
      tags,
      security,
      summary: "Import notes: a Notion export, an Obsidian vault, Google Docs, or Markdown, text, HTML and Word files",
      description:
        "multipart/form-data: `source` (notion, obsidian, google_docs or files), `scope` (personal or team), `name`, and one `file` field per file (a .zip is opened). At most 120 MB in all.",
      request: { params: OrgParams },
      responses: { 201: json(Import), 413: errorResponse("The import is too large"), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const size = Number(c.req.header("content-length") ?? 0);
      if (size > IMPORT_REQUEST_MAX) {
        return apiError(c, 413, "brain.import_too_large", "The import is too large");
      }
      const form = await c.req.raw.formData().catch(() => null);
      if (!form) throw new ValidationError("Send the files as a form", "brain.import_empty");
      const source = String(form.get("source") ?? "files");
      const scope = String(form.get("scope") ?? "personal");
      if (!(BRAIN_IMPORT_SOURCES as readonly string[]).includes(source)) {
        throw new ValidationError("Unknown source", "brain.import_source");
      }
      if (!(BRAIN_SCOPES as readonly string[]).includes(scope)) throw new ValidationError("Unknown scope");
      const files: { name: string; bytes: Uint8Array }[] = [];
      let total = 0;
      for (const value of form.getAll("file")) {
        if (typeof value === "string") continue;
        total += value.size;
        if (total > BRAIN_IMPORT_MAX_BYTES) {
          return apiError(c, 413, "brain.import_too_large", "The import is too large");
        }
        files.push({ name: value.name || "note.md", bytes: new Uint8Array(await value.arrayBuffer()) });
      }
      const made = await importNotes(brainDeps, c.get("user").id, orgId, {
        source: source as BrainImportSource,
        scope: scope as BrainNoteScope,
        name: String(form.get("name") ?? files[0]?.name ?? source),
        files,
      });
      return c.json(made, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/brain/imports/{importId}",
      tags,
      security,
      summary: "Delete an import and every note it brought",
      request: { params: ImportParams },
      responses: { 204: { description: "Deleted" }, ...errors },
    }),
    async (c) => {
      const { orgId, importId } = c.req.valid("param");
      await deleteImport(brainDeps, c.get("user").id, orgId, importId);
      return c.body(null, 204);
    },
  );

  return app;
}
