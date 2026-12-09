/**
 * Test fake: the Second Brain (ADR 0310), `…/brain/*`. Notes in memory per workspace; topics come from the
 * `#tags` in a note's words, so a test can see a note organized without a model. A team note becomes a Handbook page
 * in the Inbox at once (the fake wiki's), as the server does once it is organized (ADR 0310 addendum of 2026-12-09).
 */
import type {
  ApiClient,
  BrainImport,
  BrainNote,
  BrainNoteScope,
  BrainTopic,
  BrainTopicKind,
} from "@cyryx-orbit/client";
import { clone, type MockContext, MockNotFoundError, minutesAgo, mockId, perOrg } from "./context";

interface Store {
  notes: BrainNote[];
  topics: BrainTopic[];
  imports: BrainImport[];
}

const KINDS: Record<string, BrainTopicKind> = { ana: "person", leo: "person", launch: "project", site: "project" };

export function createFakeBrain(
  ctx: MockContext,
  log: (method: string, ...args: unknown[]) => void,
  wiki: ApiClient["wiki"],
): ApiClient["brain"] {
  const topicFor = (s: Store, name: string, scope: BrainNoteScope) => {
    const key = name.toLowerCase();
    let topic = s.topics.find((t) => t.name.toLowerCase() === key && t.scope === scope);
    if (!topic) {
      topic = { id: mockId("topic"), kind: KINDS[key] ?? "topic", name, scope, notes: 0 };
      s.topics.push(topic);
    }
    return topic;
  };
  const organize = (s: Store, note: BrainNote) => {
    const names = [...new Set([...note.body.matchAll(/#([\p{L}\d_-]+)/gu)].map((m) => m[1] ?? ""))].filter(Boolean);
    const seen = new Set<string>();
    const unique = names.filter((n) => !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()));
    note.topics = unique.map((n) => {
      const t = topicFor(s, n, note.scope);
      return { id: t.id, kind: t.kind, name: t.name };
    });
    note.organized = true;
  };
  const recount = (s: Store) => {
    for (const t of s.topics) t.notes = s.notes.filter((n) => n.topics.some((x) => x.id === t.id)).length;
    s.topics = s.topics.filter((t) => t.notes > 0);
  };
  const make = (s: Store, input: Partial<BrainNote>, age: number): BrainNote => {
    const at = minutesAgo(ctx.now(), age);
    const note: BrainNote = {
      id: mockId("note"),
      scope: "personal",
      kind: "note",
      via: "app",
      title: "",
      body: "",
      url: null,
      summary: "",
      topics: [],
      organized: false,
      mine: true,
      canEdit: true,
      source: {},
      importId: null,
      createdAt: at,
      updatedAt: at,
      ...input,
    };
    organize(s, note);
    s.notes.unshift(note);
    recount(s);
    return note;
  };
  const store = perOrg(async (): Promise<Store> => {
    const s: Store = { notes: [], topics: [], imports: [] };
    if (!ctx.seed) return s;
    const seed: [Partial<BrainNote>, number][] = [
      [
        {
          title: "Pricing call with Ana",
          body: "Ana wants yearly billing before the launch. Send the new plan sheet by Friday. #Ana #Launch #pricing",
          summary: "Ana asked for yearly billing before launch; plan sheet due Friday.",
        },
        30,
      ],
      [
        {
          kind: "link",
          via: "extension",
          title: "How to write a launch post",
          url: "https://example.com/launch-post",
          body: "Short story first, one clear ask, a picture of the real product. #Launch #writing",
          summary: "A launch post opens with a short story and ends with one clear ask.",
        },
        180,
      ],
      [
        {
          kind: "message",
          via: "chat",
          title: "Leo on the site hero",
          body: "The hero orbit can never be cut at any width. — Leo in #site #Leo #Site",
          summary: "Leo: the hero orbit must never be cut at any width.",
          source: { channelId: "ch_site", messageId: "m_1" },
        },
        60 * 26,
      ],
      [
        {
          kind: "voice",
          via: "phone",
          title: "Idea for onboarding",
          body: "Show the first agent's delivery before asking for a plan. #onboarding #Launch",
          summary: "Show the first delivery before asking for a plan.",
        },
        60 * 50,
      ],
      [
        {
          kind: "import",
          via: "import",
          title: "Weekly review template",
          body: "What moved, what is stuck, what is next. #writing #pricing",
          summary: "",
        },
        60 * 24 * 20,
      ],
    ];
    for (const [n, age] of seed) make(s, n, age);
    return s;
  });
  const seen = (s: Store, scope?: BrainNoteScope) => s.notes.filter((n) => !scope || n.scope === scope);
  const find = (s: Store, id: string) => {
    const note = s.notes.find((n) => n.id === id);
    if (!note) throw new MockNotFoundError(`note ${id}`);
    return note;
  };
  /** A note made a Handbook page in the Inbox, and gone from the notes (`publishNote`). */
  const publish = async (orgId: string, s: Store, note: BrainNote) => {
    const page = await wiki.create(orgId, {
      title: note.title || note.body.slice(0, 60),
      body: note.url ? `<${note.url}>\n\n${note.body}` : note.body,
      folder: "Inbox",
      tags: note.topics.map((t) => t.name),
    });
    s.notes = s.notes.filter((n) => n.id !== note.id);
    recount(s);
    return { slug: page.slug, title: page.title };
  };
  const brief: ApiClient["brain"]["brief"] = async (orgId, period) => {
    const s = await store(orgId);
    const since = ctx.now().getTime() - (period === "day" ? 1 : 7) * 86_400_000;
    const changed = (await wiki.tree(orgId))
      .filter((p) => Date.parse(p.updatedAt) > since)
      .slice(0, 3)
      .map((p) => ({ slug: p.slug, title: p.title }));
    const fresh = s.notes.filter(
      (n) => Date.parse(n.createdAt) > ctx.now().getTime() - (period === "day" ? 1 : 7) * 86_400_000,
    );
    const back = s.notes.filter((n) => !fresh.includes(n)).slice(0, period === "day" ? 2 : 4);
    const lines = [
      ...(fresh.length
        ? [
            {
              text: `You kept ${fresh.length} notes, most about the launch and pricing.`,
              kind: "new" as const,
              notes: fresh.slice(0, 3).map((n) => ({ id: n.id, title: n.title })),
              pages: [],
            },
          ]
        : []),
      ...(changed.length
        ? [{ text: "The team changed these Handbook pages.", kind: "new" as const, notes: [], pages: changed }]
        : []),
      ...(back.length
        ? [
            {
              text: "Worth a second look before Friday.",
              kind: "back" as const,
              notes: back.map((n) => ({ id: n.id, title: n.title })),
              pages: [],
            },
          ]
        : []),
      ...(fresh.length ? [{ text: "Send Ana the plan sheet.", kind: "next" as const, notes: [], pages: [] }] : []),
    ];
    return { period, day: ctx.now().toISOString().slice(0, 10), lines, via: "ai", createdAt: ctx.now().toISOString() };
  };
  return {
    notes: async (orgId, query = {}) => {
      const s = await store(orgId);
      const q = query.q?.toLowerCase().trim() ?? "";
      const list = seen(s, query.scope)
        .filter((n) => !query.topicId || n.topics.some((t) => t.id === query.topicId))
        .filter((n) => !query.importId || n.importId === query.importId)
        .filter((n) => !q || `${n.title} ${n.body} ${n.summary}`.toLowerCase().includes(q))
        .filter((n) => !query.before || n.createdAt < query.before);
      const limit = query.limit ?? 50;
      return clone({ notes: list.slice(0, limit), more: list.length > limit });
    },
    note: async (orgId, noteId) => clone(find(await store(orgId), noteId)),
    capture: async (orgId, input) => {
      log("brain.capture", orgId, input);
      const s = await store(orgId);
      const body = input.body?.trim() ?? "";
      const url = input.url ?? (/^https?:\/\/\S+$/.test(body) ? body : null);
      const made = clone(
        make(
          s,
          {
            scope: input.scope ?? "personal",
            kind: input.message ? "message" : url ? "link" : "note",
            via: input.message ? "chat" : (input.via ?? "app"),
            title: input.title?.trim() || (url ? new URL(url).host : body.split("\n")[0]?.slice(0, 80) || ""),
            body: url && body === url ? "" : body,
            url,
            source: input.message ?? {},
          },
          0,
        ),
      );
      if (made.scope === "team") await publish(orgId, s, find(s, made.id));
      return made;
    },
    // Kepler's DM: the fake's right hand (`withRightHand`'s `KEPLER_ID`), which a test adds to see the DM open.
    startHandbook: async (orgId, input) => {
      log("brain.startHandbook", orgId, input);
      return { channelId: `dm-kepler-${orgId}`, agentId: "00000000-0000-4000-8000-0000000000a9" };
    },
    makePage: async (orgId, noteId) => {
      log("brain.makePage", orgId, noteId);
      const s = await store(orgId);
      return publish(orgId, s, find(s, noteId));
    },
    update: async (orgId, noteId, patch) => {
      log("brain.update", orgId, noteId, patch);
      const s = await store(orgId);
      const note = find(s, noteId);
      Object.assign(note, patch, { updatedAt: ctx.now().toISOString() });
      organize(s, note);
      recount(s);
      return clone(note);
    },
    remove: async (orgId, noteId) => {
      log("brain.remove", orgId, noteId);
      const s = await store(orgId);
      s.notes = s.notes.filter((n) => n.id !== noteId);
      recount(s);
    },
    topics: async (orgId) => clone({ topics: (await store(orgId)).topics }),
    topic: async (orgId, topicId) => {
      const s = await store(orgId);
      const topic = s.topics.find((t) => t.id === topicId);
      if (!topic) throw new MockNotFoundError(`topic ${topicId}`);
      const withIt = s.notes.filter((n) => n.topics.some((t) => t.id === topicId));
      const related = s.topics
        .filter((t) => t.id !== topicId)
        .map((t) => ({
          id: t.id,
          kind: t.kind,
          name: t.name,
          notes: withIt.filter((n) => n.topics.some((x) => x.id === t.id)).length,
        }))
        .filter((t) => t.notes > 0);
      return clone({ ...topic, related });
    },
    graph: async (orgId) => {
      const s = await store(orgId);
      const links: { from: string; to: string; notes: number }[] = [];
      for (const a of s.topics)
        for (const b of s.topics) {
          if (a.id >= b.id) continue;
          const notes = s.notes.filter(
            (n) => n.topics.some((t) => t.id === a.id) && n.topics.some((t) => t.id === b.id),
          ).length;
          if (notes > 0) links.push({ from: a.id, to: b.id, notes });
        }
      return clone({ topics: s.topics, links, notes: s.notes.length });
    },
    ask: async (orgId, question, scope) => {
      log("brain.ask", orgId, question, scope);
      const s = await store(orgId);
      const words = question
        .toLowerCase()
        .split(/\W+/)
        .filter((w) => w.length > 2);
      const pages =
        scope === "personal"
          ? []
          : (await wiki.tree(orgId))
              .filter((p) => words.some((w) => p.title.toLowerCase().includes(w)))
              .slice(0, 6)
              .map((p) => ({ slug: p.slug, title: p.title, folder: p.folder, excerpt: "", updatedAt: p.updatedAt }));
      const sources = seen(s, scope)
        .filter((n) => words.some((w) => `${n.title} ${n.body}`.toLowerCase().includes(w)))
        .slice(0, 5);
      if (pages.length + sources.length === 0)
        return { answer: null, pages: [], sources: [], used: [], reason: "nothing" };
      const answer = [
        ...pages.map((p, i) => `${p.title} [${i + 1}]`),
        ...sources.map((n, i) => `${n.summary || n.title} [${pages.length + i + 1}]`),
      ].join(" ");
      const total = pages.length + sources.length;
      return clone({ answer, pages, sources, used: [...Array(total).keys()].map((i) => i + 1), reason: null });
    },
    brief,
    rewriteBrief: async (orgId, period, language) => {
      log("brain.rewriteBrief", orgId, period, language);
      return brief(orgId, period, language);
    },
    imports: async (orgId) => clone({ imports: (await store(orgId)).imports }),
    importNotes: async (orgId, input) => {
      log("brain.importNotes", orgId, input.source, input.files.length);
      const s = await store(orgId);
      const id = mockId("import");
      for (const f of input.files) {
        const title = f.name.replace(/\.\w+$/, "");
        // A team import is Handbook pages, in a folder named for its source.
        if (input.scope === "team") await wiki.create(orgId, { title, body: "", folder: input.name, tags: [] });
        else make(s, { kind: "import", via: "import", title, importId: id, scope: input.scope }, 0);
      }
      const row: BrainImport = {
        id,
        source: input.source,
        name: input.name,
        scope: input.scope,
        notes: input.files.length,
        skipped: 0,
        createdAt: ctx.now().toISOString(),
      };
      s.imports.unshift(row);
      return clone(row);
    },
    removeImport: async (orgId, importId) => {
      log("brain.removeImport", orgId, importId);
      const s = await store(orgId);
      s.notes = s.notes.filter((n) => n.importId !== importId);
      s.imports = s.imports.filter((i) => i.id !== importId);
      recount(s);
    },
  };
}
