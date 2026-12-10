import { afterEach, describe, expect, test } from "bun:test";
import { and, eq, schema } from "@cyryx-orbit/db";
import {
  askBrain,
  BRAIN_ORGANIZE_JOB,
  brainGraph,
  captureMessage,
  captureNote,
  createWikiPage,
  deleteImport,
  deleteNote,
  frontMatter,
  getBrief,
  getNote,
  importNotes,
  listImports,
  listNotes,
  listTopics,
  makePage,
  notionName,
  organizeNote,
  ownTopicsOf,
  parseImport,
  postPersonMessage,
  runAuthorityById,
  startHandbookWithKepler,
  topicKey,
  updateNote,
} from "../src";
import { handbookAnswers, handbookWebsite } from "../src/brain/kepler-start";
import { isAgentOnlyNotice, noticeText } from "../src/notices";
import { rightHandId } from "../src/right-hand";
import { zip } from "../src/zip";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as unknown as Fixture;
});

const deps = () => ({ db: f.db, pubsub: f.pubsub });
const enc = (text: string) => new TextEncoder().encode(text);
const organizeJobs = async () =>
  (await f.db.select().from(schema.outbox).where(eq(schema.outbox.kind, BRAIN_ORGANIZE_JOB))).map(
    (j) => (j.payload as { noteId: string }).noteId,
  );
/** The fake model answers every call with this JSON. */
const answering = (json: unknown) => () => ({ chunks: [JSON.stringify(json)] });

describe("Second Brain: notes and who sees them (ADR 0310)", () => {
  test("a personal note is its owner's alone; a team note is every member's, edited by its owner", async () => {
    f = await setup();
    const bianca = await addMember(f.db, f.org.id, "member", "Bianca");
    const mine = await captureNote(deps(), f.owner.id, f.org.id, { via: "app", body: "Call the bank #finance" });
    const team = await captureNote(deps(), f.owner.id, f.org.id, {
      via: "app",
      scope: "team",
      body: "Launch on Friday",
    });
    expect(mine).toMatchObject({ scope: "personal", kind: "note", title: "Call the bank #finance", mine: true });
    // Kept notes go to be organized.
    expect(await organizeJobs()).toEqual([mine.id, team.id]);

    const seen = await listNotes(deps(), bianca.id, f.org.id);
    expect(seen.notes.map((n) => n.id)).toEqual([team.id]);
    expect(seen.notes[0]).toMatchObject({ mine: false, canEdit: false });
    await expect(getNote(deps(), bianca.id, f.org.id, mine.id)).rejects.toThrow();
    await expect(updateNote(deps(), bianca.id, f.org.id, team.id, { title: "Mine now" })).rejects.toThrow();
    await expect(deleteNote(deps(), bianca.id, f.org.id, team.id)).rejects.toThrow();

    const moved = await updateNote(deps(), f.owner.id, f.org.id, mine.id, { scope: "team" });
    expect(moved.scope).toBe("team");
    expect((await listNotes(deps(), bianca.id, f.org.id)).notes).toHaveLength(2);
    await deleteNote(deps(), f.owner.id, f.org.id, mine.id);
    expect((await listNotes(deps(), f.owner.id, f.org.id)).notes.map((n) => n.id)).toEqual([team.id]);
  });

  test("a pasted link is kept as a link; search finds words by their start", async () => {
    f = await setup();
    const link = await captureNote(deps(), f.owner.id, f.org.id, { via: "app", body: "https://example.com/pricing" });
    expect(link).toMatchObject({ kind: "link", url: "https://example.com/pricing" });
    await captureNote(deps(), f.owner.id, f.org.id, { via: "app", body: "Quarterly invoices for Acme" });
    const found = await listNotes(deps(), f.owner.id, f.org.id, { q: "invoi" });
    expect(found.notes.map((n) => n.title)).toEqual(["Quarterly invoices for Acme"]);
    await expect(captureNote(deps(), f.owner.id, f.org.id, { via: "app", body: "  " })).rejects.toThrow();
  });

  test("a message is kept with who said it and where; a confidential one stays in its thread", async () => {
    f = await setup();
    const m = await postPersonMessage(deps(), f.owner.id, f.org.id, f.general.id, { body: "Ship the beta on Monday" });
    const kept = await captureMessage(deps(), f.owner.id, f.org.id, { channelId: f.general.id, messageId: m.id });
    expect(kept).toMatchObject({ kind: "message", via: "chat" });
    expect(kept.body).toContain("Ship the beta on Monday");
    expect(kept.source).toMatchObject({ channelId: f.general.id, messageId: m.id });

    await f.db
      .update(schema.messages)
      .set({ meta: { sealedBody: "secret" } })
      .where(eq(schema.messages.id, m.id));
    await expect(
      captureMessage(deps(), f.owner.id, f.org.id, { channelId: f.general.id, messageId: m.id }),
    ).rejects.toMatchObject({ code: "brain.confidential" });
  });

  test("the line under a kept message is in the language of who kept it", async () => {
    f = await setup();
    const m = await postPersonMessage(deps(), f.owner.id, f.org.id, f.general.id, { body: "Ship the beta on Monday" });
    const day = new Date(m.createdAt).toISOString().slice(0, 10);
    const name = (
      await f.db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, f.owner.id))
    )[0]?.name;
    const general = (
      await f.db
        .select({ name: schema.channels.name })
        .from(schema.channels)
        .where(eq(schema.channels.id, f.general.id))
    )[0]?.name;
    await f.db.update(schema.users).set({ locale: "en" }).where(eq(schema.users.id, f.owner.id));
    const english = await captureMessage(deps(), f.owner.id, f.org.id, { channelId: f.general.id, messageId: m.id });
    expect(english.body).toEndWith(`— ${name} in #${general}, ${day}`);

    await f.db.update(schema.users).set({ locale: "pt-BR" }).where(eq(schema.users.id, f.owner.id));
    const portuguese = await captureMessage(deps(), f.owner.id, f.org.id, { channelId: f.general.id, messageId: m.id });
    expect(portuguese.body).toEndWith(`— ${name} em #${general}, ${day}`);
  });
});

describe("Second Brain: organizing on its own", () => {
  test("[[links]] and #tags are topics at once; the AI adds a title, a summary, people and projects", async () => {
    f = await setup({
      reply: answering({
        title: "Pricing call with Ana",
        summary: "Ana wants yearly billing before launch.",
        topics: [
          { name: "Ana", kind: "person" },
          { name: "Launch", kind: "project" },
          { name: "pricing", kind: "topic" },
        ],
      }),
    });
    expect(ownTopicsOf("See [[Launch plan]] and #pricing, #pricing again")).toEqual(["Launch plan", "pricing"]);
    expect(topicKey("  Café  Ação ")).toBe("cafe acao");
    const note = await captureNote(deps(), f.owner.id, f.org.id, {
      via: "app",
      body: "Ana wants yearly billing before the launch #Pricing",
    });
    expect(await organizeNote(f.context, { orgId: f.org.id, noteId: note.id })).toBe("organized");
    const read = await getNote(deps(), f.owner.id, f.org.id, note.id);
    expect(read).toMatchObject({
      title: "Pricing call with Ana",
      summary: "Ana wants yearly billing before launch.",
      organized: true,
    });
    expect(read.topics.map((t) => [t.kind, t.name]).sort()).toEqual([
      ["person", "Ana"],
      ["project", "Launch"],
      ["topic", "Pricing"],
    ]);
    const topics = await listTopics(deps(), f.owner.id, f.org.id);
    expect(topics).toHaveLength(3);
    const graph = await brainGraph(deps(), f.owner.id, f.org.id);
    expect(graph.links).toHaveLength(3);
    expect(graph.notes).toBe(1);
    // Someone else sees none of a personal note's topics.
    const bianca = await addMember(f.db, f.org.id, "member", "Bianca");
    expect(await listTopics(deps(), bianca.id, f.org.id)).toEqual([]);
    expect(await organizeNote(f.context, { orgId: f.org.id, noteId: crypto.randomUUID() })).toBe("gone");
  });

  test("with no AI a note keeps its own tags and is marked as left plain", async () => {
    f = await setup();
    await f.db.update(schema.providerCredentials).set({ revokedAt: new Date() });
    const note = await captureNote(deps(), f.owner.id, f.org.id, { via: "app", body: "Read #books later" });
    expect(await organizeNote(f.context, { orgId: f.org.id, noteId: note.id })).toBe("plain");
    const read = await getNote(deps(), f.owner.id, f.org.id, note.id);
    expect(read.topics.map((t) => t.name)).toEqual(["books"]);
    const [row] = await f.db.select().from(schema.brainNotes).where(eq(schema.brainNotes.id, note.id));
    expect(row?.organizeSkipped).toBe("none");
  });
});

describe("Second Brain: asking and the brief", () => {
  test("an answer comes only from the notes, with its sources; nothing kept says so", async () => {
    f = await setup({ reply: answering({ answer: "Ana wants yearly billing [1].", used: [1] }) });
    expect((await askBrain(f.context, f.owner.id, f.org.id, { question: "What did Ana want?" })).reason).toBe(
      "nothing",
    );
    await captureNote(deps(), f.owner.id, f.org.id, { via: "app", body: "Ana wants yearly billing before launch" });
    const out = await askBrain(f.context, f.owner.id, f.org.id, { question: "What does Ana want for billing?" });
    expect(out.answer).toBe("Ana wants yearly billing [1].");
    expect(out.sources.map((s) => s.title)).toEqual(["Ana wants yearly billing before launch"]);
    expect(out.reason).toBeNull();
    const prompt = JSON.stringify(f.provider.calls.at(-1)?.request);
    expect(prompt).toContain("Ana wants yearly billing before launch");
    await expect(askBrain(f.context, f.owner.id, f.org.id, { question: " " })).rejects.toMatchObject({
      code: "brain.empty_question",
    });
  });

  test("with no AI the question still gets the notes that match", async () => {
    f = await setup();
    await f.db.update(schema.providerCredentials).set({ revokedAt: new Date() });
    await captureNote(deps(), f.owner.id, f.org.id, { via: "app", body: "Ana wants yearly billing" });
    const out = await askBrain(f.context, f.owner.id, f.org.id, { question: "billing" });
    expect(out).toMatchObject({ answer: null, reason: "no_ai" });
    expect(out.sources).toHaveLength(1);
  });

  test("the day's brief: what was kept and an old note back, kept for the day and written again on request", async () => {
    const now = new Date("2026-12-09T15:00:00Z");
    f = await setup({
      reply: answering({ lines: [{ text: "You kept one note about billing.", kind: "new", notes: [1] }] }),
    });
    const old = await captureNote(deps(), f.owner.id, f.org.id, { via: "app", body: "An old idea about onboarding" });
    await f.db
      .update(schema.brainNotes)
      .set({ createdAt: new Date("2026-11-01T10:00:00Z") })
      .where(eq(schema.brainNotes.id, old.id));
    await captureNote(deps(), f.owner.id, f.org.id, { via: "app", body: "Ana wants yearly billing" });
    const context = { ...f.context, now: () => now };
    const brief = await getBrief(context, f.owner.id, f.org.id, { period: "day", language: "en" });
    expect(brief).toMatchObject({ period: "day", via: "ai" });
    expect(brief.lines[0]?.text).toBe("You kept one note about billing.");
    const calls = f.provider.calls.length;
    await getBrief(context, f.owner.id, f.org.id, { period: "day", language: "en" });
    expect(f.provider.calls.length).toBe(calls);
    await getBrief(context, f.owner.id, f.org.id, { period: "day", language: "en", refresh: true });
    expect(f.provider.calls.length).toBe(calls + 1);
    const [back] = await f.db.select().from(schema.brainNotes).where(eq(schema.brainNotes.id, old.id));
    expect(back?.resurfacedAt).not.toBeNull();
  });
});

describe("Second Brain: imports", () => {
  test("Notion names lose their id, front matter gives tags and a title", () => {
    expect(notionName("Launch plan 0123456789abcdef0123456789abcdef.md")).toBe("Launch plan");
    expect(frontMatter("---\ntitle: Plan\ntags: [launch, q1]\n---\nBody")).toEqual({
      body: "Body",
      tags: ["launch", "q1"],
      title: "Plan",
    });
  });

  test("an Obsidian vault in a zip: one note a file, its folder a topic, its app files skipped", async () => {
    const bytes = zip([
      ["vault/Projects/Launch.md", "# Launch\nShip it. #q1"],
      ["vault/Inbox.txt", "Buy stamps"],
      ["vault/.obsidian/workspace.json", "{}"],
      ["vault/picture.png", new Uint8Array([1, 2, 3])],
    ]);
    const parsed = await parseImport([{ name: "vault.zip", bytes }]);
    expect(parsed.notes.map((n) => n.title).sort()).toEqual(["Inbox", "Launch"]);
    expect(parsed.notes.find((n) => n.title === "Launch")?.topics).toEqual(expect.arrayContaining(["Projects", "q1"]));
    expect(parsed.skipped).toBe(1);
  });

  test("an import writes its notes, lists itself, and deleting it takes its notes away", async () => {
    f = await setup();
    const done = await importNotes(deps(), f.owner.id, f.org.id, {
      source: "obsidian",
      name: "vault",
      scope: "personal",
      files: [
        { name: "Launch.md", bytes: enc("# Launch\nShip it #q1") },
        { name: "Ideas.md", bytes: enc("More ideas") },
      ],
    });
    expect(done).toMatchObject({ source: "obsidian", notes: 2, skipped: 0 });
    expect((await listImports(deps(), f.owner.id, f.org.id)).map((i) => i.id)).toEqual([done.id]);
    const notes = await listNotes(deps(), f.owner.id, f.org.id, { importId: done.id });
    expect(notes.notes.map((n) => n.via)).toEqual(["import", "import"]);
    await expect(
      importNotes(deps(), f.owner.id, f.org.id, { source: "files", name: "x", scope: "personal", files: [] }),
    ).rejects.toMatchObject({ code: "brain.import_empty" });
    const bianca = await addMember(f.db, f.org.id, "member", "Bianca");
    await expect(deleteImport(deps(), bianca.id, f.org.id, done.id)).rejects.toThrow();
    await deleteImport(deps(), f.owner.id, f.org.id, done.id);
    expect((await listNotes(deps(), f.owner.id, f.org.id)).notes).toEqual([]);
    const left = await f.db
      .select()
      .from(schema.brainTopics)
      .where(and(eq(schema.brainTopics.orgId, f.org.id)));
    expect(left).toEqual([]);
  });
});

describe("the Handbook is the team's second brain (ADR 0310, addendum of 2026-12-09)", () => {
  test("a team note, once organized, becomes a Handbook page in the Inbox with its topics as tags", async () => {
    f = await setup({
      reply: answering({
        title: "Launch on Friday",
        summary: "The launch moves to Friday.",
        topics: [{ name: "Launch", kind: "project" }],
      }),
    });
    const note = await captureNote(deps(), f.owner.id, f.org.id, {
      via: "app",
      scope: "team",
      body: "We launch on Friday, not Thursday #release",
    });
    expect(await organizeNote(f.context, { orgId: f.org.id, noteId: note.id })).toBe("published");
    const [page] = await f.db.select().from(schema.wikiPages).where(eq(schema.wikiPages.orgId, f.org.id));
    expect(page).toMatchObject({ title: "Launch on Friday", folder: "Inbox" });
    expect(page?.body).toContain("We launch on Friday, not Thursday");
    expect([...(page?.tags ?? [])].sort()).toEqual(["launch", "release"]);
    // The note became the page: it is no note any more, and its topics went with it.
    expect((await listNotes(deps(), f.owner.id, f.org.id)).notes).toEqual([]);
    expect(await f.db.select().from(schema.brainTopics)).toEqual([]);
  });

  test("a personal note stays a note until its owner makes it a page; who can't edit the Handbook keeps notes for themselves", async () => {
    f = await setup();
    await f.db.update(schema.providerCredentials).set({ revokedAt: new Date() });
    const note = await captureNote(deps(), f.owner.id, f.org.id, { via: "app", body: "Refund rule: 30 days #support" });
    expect(await organizeNote(f.context, { orgId: f.org.id, noteId: note.id })).toBe("plain");
    expect(await f.db.select().from(schema.wikiPages)).toEqual([]);
    const bianca = await addMember(f.db, f.org.id, "member", "Bianca");
    await expect(makePage(deps(), bianca.id, f.org.id, note.id)).rejects.toThrow();
    const page = await makePage(deps(), f.owner.id, f.org.id, note.id, "Support");
    expect(page.title).toBe("Refund rule: 30 days support");
    const [row] = await f.db.select().from(schema.wikiPages).where(eq(schema.wikiPages.slug, page.slug));
    expect(row).toMatchObject({ folder: "Support", tags: ["support"] });
    expect((await listNotes(deps(), f.owner.id, f.org.id)).notes).toEqual([]);

    const [everyone] = await f.db
      .select()
      .from(schema.orgRoles)
      .where(and(eq(schema.orgRoles.orgId, f.org.id), eq(schema.orgRoles.kind, "everyone")));
    await f.db
      .update(schema.orgRoles)
      .set({ permissions: (everyone?.permissions ?? []).filter((k) => k !== "edit_wiki") })
      .where(eq(schema.orgRoles.id, everyone?.id ?? ""));
    await expect(
      captureNote(deps(), bianca.id, f.org.id, { via: "app", scope: "team", body: "For everyone" }),
    ).rejects.toMatchObject({ code: "brain.handbook_writer" });
    expect(await captureNote(deps(), bianca.id, f.org.id, { via: "app", body: "Just for me" })).toMatchObject({
      scope: "personal",
    });
  });

  test("asking reads the Handbook pages first, then my notes, numbered as the answer cites them", async () => {
    f = await setup({ reply: answering({ answer: "Refunds take 30 days [1]; Ana asked for 45 [2].", used: [1, 2] }) });
    await createWikiPage(deps(), { type: "person", userId: f.owner.id }, f.org.id, {
      title: "Refund policy",
      body: "Refunds are accepted for 30 days after purchase.",
    });
    await captureNote(deps(), f.owner.id, f.org.id, { via: "app", body: "Ana asked for refunds of 45 days" });
    const out = await askBrain(f.context, f.owner.id, f.org.id, { question: "How many days for refunds?" });
    expect(out.pages.map((p) => p.title)).toEqual(["Refund policy"]);
    expect(out.sources.map((s) => s.title)).toEqual(["Ana asked for refunds of 45 days"]);
    expect(out.used).toEqual([1, 2]);
    const prompt = JSON.stringify(f.provider.calls.at(-1)?.request);
    expect(prompt).toContain("[1] Handbook page: Refund policy");
    expect(prompt).toContain("[2] Note: Ana asked for refunds of 45 days");
  });

  test("the brief names the Handbook pages that changed, as links", async () => {
    const now = new Date();
    f = await setup({
      reply: answering({ lines: [{ text: "The refund policy changed.", kind: "new", notes: [1] }] }),
    });
    await createWikiPage(deps(), { type: "person", userId: f.owner.id }, f.org.id, {
      title: "Refund policy",
      body: "30 days.",
    });
    const brief = await getBrief({ ...f.context, now: () => now }, f.owner.id, f.org.id, { period: "day" });
    expect(brief.lines[0]).toMatchObject({ text: "The refund policy changed.", notes: [] });
    expect(brief.lines[0]?.pages.map((p) => p.title)).toEqual(["Refund policy"]);
  });

  test("an import for the team lands as Handbook pages under its name; deleting it sends them to the trash", async () => {
    f = await setup();
    const done = await importNotes(deps(), f.owner.id, f.org.id, {
      source: "notion",
      name: "Notion",
      scope: "team",
      files: [
        { name: "Sales/Playbook 0123456789abcdef0123456789abcdef.md", bytes: enc("# Playbook\nCall first #sales") },
        { name: "Ideas.md", bytes: enc("More ideas") },
      ],
    });
    expect(done).toMatchObject({ source: "notion", scope: "team", notes: 2 });
    const pages = await f.db.select().from(schema.wikiPages).where(eq(schema.wikiPages.orgId, f.org.id));
    expect(pages.map((p) => [p.folder, p.title]).sort()).toEqual([
      ["Notion", "Ideas"],
      ["Notion/Sales", "Playbook"],
    ]);
    expect((await listNotes(deps(), f.owner.id, f.org.id)).notes).toEqual([]);
    await deleteImport(deps(), f.owner.id, f.org.id, done.id);
    const after = await f.db.select().from(schema.wikiPages).where(eq(schema.wikiPages.orgId, f.org.id));
    expect(after.every((p) => p.deletedAt !== null)).toBe(true);
    expect(await listImports(deps(), f.owner.id, f.org.id)).toEqual([]);
  });
});

describe("building the Handbook with Kepler (ADR 0310, addendum of 2026-12-09)", () => {
  test("the answers and the website go to Kepler in the person's DM, as a brief only Kepler reads, run for that person", async () => {
    f = await setup({ rightHand: true });
    const kepler = await rightHandId(f.db, f.org.id);
    const out = await startHandbookWithKepler(deps(), f.owner.id, f.org.id, {
      answers: { what: "We sell handmade furniture.", customers: "  ", first: "Where files live." },
      website: "acme.example",
    });
    expect(out.agentId).toBe(kepler as string);
    const [notice] = await f.db
      .select()
      .from(schema.messages)
      .where(and(eq(schema.messages.channelId, out.channelId), eq(schema.messages.authorAgentId, out.agentId)));
    if (!notice) throw new Error("no notice");
    expect(isAgentOnlyNotice(notice.meta)).toBe(true);
    const n = notice.meta.notice as { kind: string; text: string; refs: Record<string, string> };
    expect(n.kind).toBe("handbook_start");
    expect(n.refs).toEqual({ personId: f.owner.id });
    expect(n.text).toContain("What the company does:\nWe sell handmade furniture.");
    expect(n.text).toContain("What every new person should know first:\nWhere files live.");
    // An empty answer is left out.
    expect(n.text).not.toContain("Who its customers are");
    expect(n.text).toContain("https://acme.example/");
    expect(n.text).toContain("search_wiki");
    expect(n.text).toContain("create_wiki_page");
    expect(n.text).toContain("«Inbox»");
    expect(noticeText(notice.meta, false)).toContain("build the team's Handbook");
    const [run] = await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.triggerMessageId, notice.id));
    expect(run).toMatchObject({ agentId: out.agentId, trigger: "dm" });
    expect(await runAuthorityById(f.db, f.org.id, run?.id as string)).toEqual({ kind: "person", personId: f.owner.id });
  });

  test("only who edits the Handbook starts it, and only where Kepler is", async () => {
    f = await setup({ rightHand: true });
    const bianca = await addMember(f.db, f.org.id, "member", "Bianca");
    const [everyone] = await f.db
      .select()
      .from(schema.orgRoles)
      .where(and(eq(schema.orgRoles.orgId, f.org.id), eq(schema.orgRoles.kind, "everyone")));
    await f.db
      .update(schema.orgRoles)
      .set({ permissions: (everyone?.permissions ?? []).filter((k) => k !== "edit_wiki") })
      .where(eq(schema.orgRoles.id, everyone?.id ?? ""));
    await expect(startHandbookWithKepler(deps(), bianca.id, f.org.id, { answers: {} })).rejects.toMatchObject({
      code: "brain.handbook_writer",
    });
    await f.db.update(schema.agents).set({ archivedAt: new Date() }).where(eq(schema.agents.builtin, "right_hand"));
    await expect(startHandbookWithKepler(deps(), f.owner.id, f.org.id, { answers: {} })).rejects.toMatchObject({
      code: "brain.no_kepler",
    });
  });

  test("a website is read as an http(s) address; answers are trimmed, cut and kept in order", () => {
    expect(handbookWebsite("acme.example")).toBe("https://acme.example/");
    expect(handbookWebsite("http://acme.example/about")).toBe("http://acme.example/about");
    expect(handbookWebsite("javascript:alert(1)")).toBeNull();
    expect(handbookWebsite("localhost")).toBeNull();
    expect(handbookWebsite("  ")).toBeNull();
    expect(handbookAnswers({ first: " b ", what: "a", tools: "x".repeat(3000) })).toEqual([
      ["what", "a"],
      ["tools", "x".repeat(2000)],
      ["first", "b"],
    ]);
  });
});
