import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import { createCalendarEvent, createIssue, keplerLaneHandlers } from "../src";
import { postAgenda } from "../src/right-hand-agenda";
import { followLane } from "../src/right-hand-follow";
import { setKeplerPrefs } from "../src/right-hand-prefs";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});
const now = new Date("2026-12-23T12:00:00Z");
const deps = () => ({ db: f.db, pubsub: f.pubsub });
const person = () => ({ type: "person" as const, id: f.owner.id });
async function init() {
  f = await setup({ rightHand: true });
  await f.db
    .update(schema.organizationMembers)
    .set({ timezone: "America/Sao_Paulo" })
    .where(eq(schema.organizationMembers.userId, f.owner.id));
}
const level = (agendaLevel: number) => setKeplerPrefs(f.db, f.org.id, f.owner.id, { agendaLevel, dayHour: 9 });
const meeting = (minutes: number, guest: string) =>
  createCalendarEvent(deps(), f.owner.id, f.org.id, {
    title: "Private test title",
    start: new Date(+now + minutes * 60000).toISOString(),
    end: new Date(+now + (minutes + 30) * 60000).toISOString(),
    participants: [person(), { type: "person", id: guest }],
  });
const tick = () => followLane.sweep!(f.db, now);
const deliver = () => postAgenda(deps(), f.org.id, { userId: f.owner.id }, now);
const alerts = async () =>
  (await f.db.select().from(schema.messages)).filter((m) => String(m.meta.bodyCode).startsWith("agenda_"));

test("private agenda opt-in, local time, level, replay and pause after scheduling", async () => {
  await init();
  const { addMember } = await import("./fixtures");
  const guest = await addMember(f.db, f.org.id, "member");
  await meeting(25, guest.id);
  expect(await tick()).toBe(0);
  await level(1);
  await deliver();
  expect(await alerts()).toHaveLength(0);
  await level(2);
  expect(await tick()).toBe(1);
  expect(await tick()).toBe(0);
  await level(0);
  await deliver();
  expect(await alerts()).toHaveLength(0);
  await level(2);
  await deliver();
  await deliver();
  const items = await alerts();
  expect(items).toHaveLength(1);
  expect(items[0]?.body).toContain("09:25");
  expect(items[0]?.body).not.toContain("Private test title");
  expect(items[0]?.meta.forUserId).toBe(f.owner.id);
  expect(items[0]?.channelId).not.toBe(f.general.id);
  expect(items[0]?.agentRunId).toBeNull();
  expect(keplerLaneHandlers(deps() as never)["right_hand.agenda"]).toBeDefined();
});

test("private agenda skips declined meetings and restores only open personal deadlines", async () => {
  await init();
  const { addMember } = await import("./fixtures");
  const guest = await addMember(f.db, f.org.id, "member");
  const event = await meeting(10, guest.id);
  await f.db
    .update(schema.calendarAttendees)
    .set({ status: "declined" })
    .where(eq(schema.calendarAttendees.eventId, event.id));
  const task = async (date: string, id: string) =>
    createIssue(deps(), { type: "person", userId: f.owner.id }, f.org.id, {
      title: "QA",
      dueDate: date,
      assignees: [{ type: "person", id }],
    });
  const today = await task("2026-12-23", f.owner.id);
  const tomorrow = await task("2026-12-24", f.owner.id);
  await task("2026-12-23", guest.id);
  const closed = await task("2026-12-23", f.owner.id);
  await f.db.update(schema.issues).set({ status: "done" }).where(eq(schema.issues.id, closed.id));
  await level(2);
  await deliver();
  expect((await alerts()).map((m) => m.meta.bodyParams)).toEqual([{ tasks: "#" + today.number }]);
  await level(3);
  await deliver();
  expect((await alerts()).map((m) => m.meta.bodyParams)).toContainEqual({ tasks: "#" + tomorrow.number });
  expect(await alerts()).toHaveLength(2);
  expect((await setKeplerPrefs(f.db, f.org.id, f.owner.id, { off: true })).agendaLevel).toBe(0);
});
