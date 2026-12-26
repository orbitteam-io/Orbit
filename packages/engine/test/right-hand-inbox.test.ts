import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import { type AgendaChange, agendaView, changeAgenda, createIssue, setKeplerPrefs } from "../src";
import { enqueueAgenda, postAgenda } from "../src/right-hand-agenda";
import { calendarEntries } from "../src/right-hand-sources";
import { giveMail, gmailAccount, imapAccount, type MailFixture, mailSetup } from "./mail-fixtures";

let m: MailFixture;
afterEach(async () => {
  const current = m;
  m = undefined as unknown as MailFixture;
  await current?.f.close();
});

async function init() {
  m = await mailSetup({ rightHand: true });
  const { db, org, owner, pubsub, agent } = m.f;
  const deps = { db, pubsub, mail: m.mail, connectors: m.deps };
  const now = new Date("2026-12-23T14:00:00Z");
  const view = async () => (await agendaView(deps, org.id, owner.id, now))!;
  const act = async (cmd: Omit<AgendaChange, "rev">) =>
    changeAgenda(deps, org.id, owner.id, { ...cmd, rev: (await view()).rev }, now);
  const select = (id: string) => act({ op: "select", id, agentId: agent.id });
  const run = () => postAgenda(deps, org.id, { userId: owner.id }, now);
  const notices = async () =>
    (await db.select().from(schema.messages)).filter((r) => r.meta.bodyCode === "agenda_external");
  return { db, org, owner, deps, agent, now, view, act, select, run, notices };
}

test("private follow-ups: two mailboxes, policy, opt-in, private push once, removal and lost grant", async () => {
  const { db, org, owner, now, view, act, select, run, notices } = await init();
  const a = (await gmailAccount(m)).accountId;
  const b = (await imapAccount(m)).id;
  m.box.add({
    id: "note",
    date: now.toISOString(),
    subject: "QA important",
    unread: true,
    from: { address: "qa@example.com" },
  });
  m.box.add({ id: "read", date: now.toISOString(), subject: "Already read", unread: false });
  await expect(select(a)).rejects.toThrow();
  await giveMail(m, a, "read");
  await giveMail(m, b, "read", { senders: ["other@example.com"] });
  await select(a);
  await select(b);
  expect((await view()).sources.filter((s) => s.selected)).toHaveLength(2);
  expect(await enqueueAgenda(db, now)).toBe(1);
  await run();
  expect((await view()).items.map((i) => i.title)).toEqual(["QA important"]);
  expect(await notices()).toHaveLength(0);
  await setKeplerPrefs(db, org.id, owner.id, { agendaLevel: 2 });
  await run();
  await run();
  const posts = await notices();
  expect(posts).toHaveLength(1);
  expect(posts[0]?.meta.forUserId).toBe(owner.id);
  expect(JSON.stringify(posts)).not.toContain("QA important");
  const [record] = await db
    .select()
    .from(schema.organizationMembers)
    .where(eq(schema.organizationMembers.userId, owner.id));
  expect(JSON.stringify(record?.teamWeek)).not.toContain("QA important");
  await giveMail(m, a, "none");
  expect((await view()).items).toHaveLength(0);
  expect((await view()).sources.find((s) => s.id === a)?.unavailable).toBe(true);
  await act({ op: "remove", id: a });
  expect((await view()).sources.some((s) => s.id === a && s.selected)).toBe(false);
  expect(m.box.state.sent).toHaveLength(0);
}, 30000);

test("a snoozed unread email wakes exactly once even when a refresh coincides with expiry", async () => {
  const { db, org, owner, now, view, act, select, run, notices } = await init();
  const a = (await gmailAccount(m)).accountId;
  await giveMail(m, a, "read");
  await select(a);
  m.box.add({ id: "later", date: now.toISOString(), subject: "Later", unread: true });
  await setKeplerPrefs(db, org.id, owner.id, { agendaLevel: 2 });
  await run();
  expect(await notices()).toHaveLength(1);
  await act({ op: "snooze", id: (await view()).items[0]!.id, hours: 1 });
  for (const minutes of [30, 60, 90]) {
    now.setMinutes(now.getMinutes() + 30);
    await run();
    expect(await notices()).toHaveLength(minutes < 60 ? 1 : 2);
  }
}, 30000);

test("a delayed check cannot restore an unselected mailbox", async () => {
  const { view, act, select, run } = await init();
  const a = (await gmailAccount(m)).accountId;
  await giveMail(m, a, "read");
  await select(a);
  const open = m.box.connector.open.bind(m.box.connector);
  m.box.connector.open = async (ref) => {
    const provider = await open(ref);
    const search = provider.search.bind(provider);
    provider.search = async (query) => {
      await act({ op: "remove", id: a });
      return search(query);
    };
    return provider;
  };
  await expect(run()).rejects.toMatchObject({ code: "conflict" });
  expect((await view()).sources.filter((s) => s.selected)).toHaveLength(0);
  expect((await view()).items).toHaveLength(0);
});

test("dismiss, clear, undo, snooze, completion elsewhere and stale revision", async () => {
  const { db, org, owner, deps, view, act, now } = await init();
  const task = await createIssue(deps, { type: "person", userId: owner.id }, org.id, {
    title: "Demo",
    dueDate: "2026-12-23",
    assignees: [{ type: "person", id: owner.id }],
  });
  const first = await view();
  const id = first.items[0]!.id;
  await act({ op: "snooze", id, hours: 2 });
  await expect(changeAgenda(deps, org.id, owner.id, { op: "dismiss", id, rev: first.rev }, now)).rejects.toMatchObject({
    code: "conflict",
  });
  await act({ op: "clear" });
  expect((await view()).items[0]?.status).toBe("dismiss");
  await act({ op: "undo" });
  expect((await view()).items[0]?.status).toBe("snooze");
  now.setTime(+now + 7200000);
  expect((await view()).items[0]?.status).toBe("open");
  await act({ op: "done", id });
  expect((await view()).items[0]?.status).toBe("done");
  await act({ op: "restore", id });
  await act({ op: "dismiss", id });
  now.setTime(+now + 3600001);
  expect((await view()).canUndo).toBe(false);
  await act({ op: "undo" });
  expect((await view()).items[0]?.status).toBe("dismiss");
  await db.update(schema.issues).set({ status: "done" }).where(eq(schema.issues.id, task.id));
  expect((await view()).items).toHaveLength(0);
});

test("both calendar formats skip private, declined, cancelled, all-day and personal events, preserve the id after a move", () => {
  const now = new Date("2026-12-23T14:00:00Z");
  const event = {
    id: "x",
    summary: "QA",
    subject: "Demo",
    start: { dateTime: "2026-12-23T14:30:00Z" },
    attendees: [{ email: "guest@example.com" }],
  };
  for (const outlook of [true, false]) {
    const read = (e: object) =>
      calendarEntries(outlook ? { value: [e] } : { items: [e] }, "calendar", "a", now, outlook);
    const first = read(event)[0]!;
    expect(first.title).toBe(outlook ? "Demo" : "QA");
    expect(read({ ...event, start: { dateTime: "2026-12-24T15:00:00Z" } })[0]?.id).toBe(first.id);
    for (const patch of [
      { status: "cancelled" },
      { isAllDay: true },
      { visibility: "private" },
      { isCancelled: true },
      { attendees: [] },
      { responseStatus: { response: "declined" } },
      { eventType: "focusTime" },
      { sensitivity: "private" },
    ])
      expect(read({ ...event, ...patch })).toHaveLength(0);
  }
});
