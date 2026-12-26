import { afterEach, beforeEach, expect, test } from "bun:test";
import { eq, like, rowsOf, schema, sql } from "@cyryx-orbit/db";
import {
  type Browser,
  browser,
  createTestServer,
  deletionCode,
  joinByInvitation,
  lastCode,
  seedOrg,
  signUp,
  type TestServer,
} from "./harness";

let t: TestServer;
beforeEach(async () => {
  // The isolation check signs up two independent owners on this disposable server.
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
});
afterEach(() => t.close());

const resetOrg = (b: Browser, orgId: string, json: Record<string, unknown> = {}) =>
  b(`/api/app/organizations/${orgId}/reset`, { json });
const answer = async (res: Response) => [
  res.status,
  ((await res.json().catch(() => ({}))) as { error?: { code?: string } }).error?.code,
];

/** The code that resets `orgId`, emailed and read back as the person does; the last one taken as old. */
async function resetCode(b: Browser, orgId: string) {
  await t.db
    .update(schema.verifications)
    .set({ createdAt: new Date(Date.now() - 120_000) })
    .where(like(schema.verifications.identifier, "deletion-code:%"));
  const sent = await b(`/api/app/organizations/${orgId}/reset/code`, { json: {} });
  if (sent.status !== 202) throw new Error(`reset code: ${sent.status} ${await sent.text()}`);
  await t.drain();
  return lastCode(t);
}

test("an owner resets the workspace with its own code; it starts over with its people", async () => {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, channelId } = await seedOrg(owner);
  const ana = await joinByInvitation(t, owner, orgId, "ana@example.com");
  const app = `/api/app/organizations/${orgId}`;
  expect((await owner(`${app}/channels`, { json: { name: "launch" } })).status).toBe(201);
  expect((await owner(`${app}/channels/${channelId}/messages`, { json: { body: "old news" } })).status).toBe(201);

  expect(await answer(await resetOrg(ana, orgId))).toEqual([403, "forbidden"]);
  expect(await answer(await resetOrg(owner, orgId))).toEqual([403, "reauth.code"]);
  // A deletion's code resets nothing.
  const deleting = await deletionCode(t, owner, orgId);
  expect(await answer(await resetOrg(owner, orgId, { code: deleting }))).toEqual([400, "reauth.code_wrong"]);
  const code = await resetCode(owner, orgId);
  expect(t.email.sent.at(-1)?.subject).toContain(code);

  const res = await resetOrg(owner, orgId, { code });
  expect(res.status).toBe(202);
  expect(((await res.json()) as { reset: { startedAt: string } }).reset.startedAt).toBeString();
  await t.drain();

  const channels = await t.db.select().from(schema.channels).where(eq(schema.channels.orgId, orgId));
  // #general and the starter channels, as a new workspace opens with.
  expect(channels.map((c) => c.name).sort()).toEqual(["general", "ideas", "updates"]);
  const [org] = await t.db.select().from(schema.organizations).where(eq(schema.organizations.id, orgId));
  expect([org?.resetRequestedAt, org?.onboardedAt]).toEqual([null, null]);
  const members = await t.db
    .select()
    .from(schema.organizationMembers)
    .where(eq(schema.organizationMembers.orgId, orgId));
  expect(members).toHaveLength(2);
  const audit = await t.db.select().from(schema.auditLog).where(eq(schema.auditLog.orgId, orgId));
  expect(audit.map((a) => a.action)).toEqual(
    expect.arrayContaining(["organization.reset_requested", "organization.reset"]),
  );
  // Spent: the same code resets nothing again.
  expect(await answer(await resetOrg(owner, orgId, { code }))).toEqual([400, "reauth.code_wrong"]);
});

async function populateContents(orgId: string, userId: string, channelId: string, agentId: string) {
  const db = t.db;
  const scope = "personal";
  const noteId = crypto.randomUUID();
  const topicId = crypto.randomUUID();
  const importId = crypto.randomUUID();
  await db.insert(schema.brainImports).values({ id: importId, orgId, userId, name: "notes", source: "files", scope });
  await db.insert(schema.brainNotes).values({
    id: noteId,
    orgId,
    ownerUserId: userId,
    scope,
    kind: "import",
    via: "import",
    importId,
    body: "One note",
  });
  await db.insert(schema.brainTopics).values({
    id: topicId,
    orgId,
    ownerKey: userId,
    scope,
    kind: "topic",
    name: "Sales",
    key: "sales",
  });
  await db.insert(schema.brainNoteTopics).values({ orgId, topicId, noteId });
  await db.insert(schema.brainBriefs).values({ orgId, userId, period: "day", day: "2026-12-01" });
  const expiresAt = new Date(Date.now() + 86_400_000);
  await db.insert(schema.orbiCopies).values({
    orgId,
    agentId,
    createdBy: userId,
    tokenHash: "copy-" + orgId,
    name: "QA",
    role: "QA",
    instructions: "Review",
    expiresAt,
  });
  await db.insert(schema.orbiVoices).values({ orgId, agentId, language: "en", speaker: "test" });
  const dashboardId = crypto.randomUUID();
  const widgetId = crypto.randomUUID();
  await db.insert(schema.dashboards).values({ id: dashboardId, orgId, title: "Sales", ownerUserId: userId });
  await db.insert(schema.dashboardWidgets).values({ id: widgetId, dashboardId, orgId, title: "Count", agentId });
  await db.insert(schema.reportComments).values({
    orgId,
    dashboardId,
    widgetId,
    authorId: userId,
    excerpt: "Sales",
    body: "Review",
  });
  await db.insert(schema.reportPublications).values({
    orgId,
    dashboardId,
    publisherId: userId,
    html: "<p>Sales</p>",
    tokenHash: "report-" + orgId,
    passwordHash: "unused",
    expiresAt,
  });
  const callId = crypto.randomUUID();
  await db.insert(schema.orbiCalls).values({
    id: callId,
    orgId,
    channelId,
    userId,
    participants: [{ agentId, name: "QA" }],
    endedAt: new Date(),
  });
  await db.insert(schema.orbiCallTurns).values({
    orgId,
    callId,
    agentId,
    turnId: crypto.randomUUID(),
    question: "Count?",
    status: "answered",
    answer: "1",
  });
  await db.insert(schema.crmContacts).values({
    orgId,
    id: crypto.randomUUID(),
    version: 1,
    name: "QA",
    status: "lead",
    tags: [],
    plan: "trial",
    payment: "pending",
    agentIds: [agentId],
  });
}

const contentTables = [
  "brain_briefs",
  "brain_imports",
  "brain_note_topics",
  "brain_notes",
  "brain_topics",
  "crm_contacts",
  "file_links",
  "orbi_call_turns",
  "orbi_calls",
  "orbi_copies",
  "orbi_voices",
  "report_comments",
  "report_publications",
  "routine_calendars",
] as const;

async function contentRows(orgId: string) {
  const snapshot: { table: string; data: unknown }[] = [];
  for (const table of contentTables) {
    const rows = rowsOf<{ data: unknown }>(
      await t.db.execute(
        sql`select to_jsonb(x) as data from ${sql.identifier(table)} x where x.org_id = ${orgId}::uuid`,
      ),
    );
    snapshot.push(...rows.map(({ data }) => ({ table, data })));
  }
  return snapshot;
}

test("reset revokes the old calendar and file links, leaving another workspace and its bytes intact", async () => {
  const anon = browser(t);
  async function prepare(name: string) {
    const owner = browser(t);
    await signUp(owner, name + "@example.com");
    const { orgId, agentId, channelId } = await seedOrg(owner);
    const m = schema.organizationMembers;
    const [member] = await t.db.select().from(m).where(eq(m.orgId, orgId));
    if (!member || member.role !== "owner") throw new Error("missing workspace owner");
    await populateContents(orgId, member.userId, channelId, agentId);
    const base = "/api/app/organizations/" + orgId;
    const issued = await owner(base + "/routines/calendar-link", { json: {} });
    expect(issued.status).toBe(200);
    const calendar = "/api/app/routine-calendar/" + ((await issued.json()) as { token: string }).token + ".ics";
    const made = await owner(base + "/artifacts", {
      json: { title: name, content: { kind: "table", columns: ["Name"], rows: [[name]] } },
    });
    expect(made.ok).toBe(true);
    const { id } = (await made.json()) as { id: string };
    const link = await owner(base + "/artifacts/" + id + "/public-link", { json: { hours: 1 } });
    expect(link.status).toBe(200);
    const download = "/api/app/published/" + ((await link.json()) as { token: string }).token;
    const v = schema.artifactVersions;
    const [version] = await t.db.select().from(v).where(eq(v.artifactId, id));
    if (!version) throw new Error("missing version before reset");
    const { blobKey } = version;
    expect(t.platformBlobs.objects.has(blobKey)).toBe(true);
    expect((await anon(calendar)).status).toBe(200);
    const res = await anon(download);
    expect(res.status).toBe(200);
    const file = await res.text();
    expect(file).toContain(name);
    const snapshot = await contentRows(orgId);
    expect(snapshot.map((r) => r.table)).toEqual([...contentTables]);
    return { orgId, owner, calendar, download, blobKey, file, snapshot };
  }
  const target = await prepare("target");
  const control = await prepare("control");
  expect(target.orgId).not.toBe(control.orgId);
  expect(target.blobKey).not.toBe(control.blobKey);
  const code = await resetCode(target.owner, target.orgId);
  expect((await resetOrg(target.owner, target.orgId, { code })).status).toBe(202);
  await t.drain();

  const [org] = await t.db.select().from(schema.organizations).where(eq(schema.organizations.id, target.orgId));
  expect(org?.resetRequestedAt).toBeNull();
  expect(await contentRows(target.orgId)).toEqual([]);
  expect(await contentRows(control.orgId)).toEqual(control.snapshot);
  expect((await anon(target.calendar)).status).toBe(404);
  expect((await anon(target.download)).status).toBe(404);
  expect(t.platformBlobs.objects.has(target.blobKey)).toBe(false);
  expect((await anon(control.calendar)).status).toBe(200);
  const kept = await anon(control.download);
  expect(kept.status).toBe(200);
  expect(await kept.text()).toBe(control.file);
  expect(t.platformBlobs.objects.has(control.blobKey)).toBe(true);
}, 60_000);

test("a reset that fails to start doesn't count against the workspace's day", async () => {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  await t.db.execute(sql`create function refuse_reset() returns trigger language plpgsql as $$
    begin raise exception 'refused'; end $$`);
  await t.db.execute(sql`create trigger refuse_reset before update of reset_requested_at on organizations
    for each row when (new.reset_requested_at is not null) execute function refuse_reset()`);
  const res = await resetOrg(owner, orgId, { code: await resetCode(owner, orgId) });
  expect(res.status).toBe(500);
  const day = { limit: 1, windowMs: 86_400_000 };
  expect((await t.adapters.rateLimiter.consume(`org-reset:${orgId}`, day)).allowed).toBe(true);
});
