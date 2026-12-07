import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import {
  actOnTeamWeek,
  createCalendarEvent,
  createGoal,
  createIssue,
  postTeamWeek,
  type TeamWeekCard,
  teamWeekCardOf,
} from "../src";
import { type Fixture, setup } from "./fixtures";

// The day ahead on Kepler's day card (ADR 0276, addendum of 2026-12-07): meetings nobody prepares, quiet tasks,
// drifting goals. Read from stored rows with no model.

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ZONE = "America/Sao_Paulo";
/** Friday 2026-11-06, 09:00 in São Paulo (UTC-3). */
const NINE = new Date("2026-11-06T12:00:00Z");
const deps = () => ({ db: f.db, pubsub: f.pubsub });

async function inZone() {
  await f.db
    .insert(schema.organizationSettings)
    .values({ orgId: f.org.id, timezone: ZONE })
    .onConflictDoUpdate({ target: schema.organizationSettings.orgId, set: { timezone: ZONE } });
}

const post = (slot = NINE) =>
  postTeamWeek(deps(), f.org.id, { userId: f.owner.id, slot: slot.toISOString(), period: "day" });

async function cardOf(messageId: string | null) {
  if (!messageId) throw new Error("no card posted");
  const [m] = await f.db.select().from(schema.messages).where(eq(schema.messages.id, messageId));
  const card = teamWeekCardOf(m?.meta);
  if (!m || !card) throw new Error("no card");
  return card;
}

const meeting = (title: string, at: Date, participants: { type: "person" | "agent"; id: string }[]) =>
  createCalendarEvent(deps(), f.owner.id, f.org.id, {
    title,
    start: at.toISOString(),
    end: new Date(at.getTime() + HOUR / 2).toISOString(),
    participants,
  });

test("today's meetings no agent prepares lead the day; asking Kepler sends the person's words to it", async () => {
  f = await setup({ rightHand: true });
  await inZone();
  const me = { type: "person" as const, id: f.owner.id };
  await meeting("Acme renewal call", new Date(NINE.getTime() + 5 * HOUR), [me]);
  await meeting("Board prep", new Date(NINE.getTime() + 2 * HOUR), [me]);
  // An agent attends: its fly-by prepares it. Tomorrow's, and one the person declined: not today's.
  await meeting("Support sync", new Date(NINE.getTime() + 3 * HOUR), [me, { type: "agent", id: f.agent.id }]);
  await meeting("Next week kickoff", new Date(NINE.getTime() + DAY), [me]);
  const declined = await meeting("Declined one", new Date(NINE.getTime() + HOUR), [me]);
  await f.db
    .update(schema.calendarAttendees)
    .set({ status: "declined" })
    .where(eq(schema.calendarAttendees.eventId, declined.id));

  const id = await post();
  const card = await cardOf(id);
  const row = card.moreRows?.find((r) => r.kind === "meetings");
  expect(row).toMatchObject({
    kind: "meetings",
    date: "2026-11-06",
    items: [
      { title: "Board prep", start: new Date(NINE.getTime() + 2 * HOUR).toISOString() },
      { title: "Acme renewal call", start: new Date(NINE.getTime() + 5 * HOUR).toISOString() },
    ],
  });
  // Never in `rows`: builds from before would not know it.
  expect(card.rows.some((r) => (r.kind as string) === "meetings")).toBe(false);
  expect(f.provider.calls).toHaveLength(0);

  const done: TeamWeekCard = await actOnTeamWeek(deps(), f.owner.id, f.org.id, id as string, {
    rowId: row?.id ?? "",
    text: "Prepare me for today's meetings: Board prep at 11:00, Acme renewal call at 14:00.",
  });
  expect(done.done[row?.id ?? ""]).toBeDefined();
  const [asked] = await f.db
    .select()
    .from(schema.messages)
    .where(
      eq(schema.messages.body, "Prepare me for today's meetings: Board prep at 11:00, Acme renewal call at 14:00."),
    );
  expect(asked?.authorUserId).toBe(f.owner.id);
});

test("an open task gone quiet for three days, and a goal read as drifting, are said once", async () => {
  f = await setup({ rightHand: true });
  await inZone();
  const agent = { type: "agent" as const, id: f.agent.id };
  const person = { type: "person" as const, userId: f.owner.id };
  const quiet = await createIssue(deps(), person, f.org.id, { title: "Send Acme the proposal", assignees: [agent] });
  const moving = await createIssue(deps(), person, f.org.id, { title: "Moving along", assignees: [agent] });
  const old = new Date(NINE.getTime() - 4 * DAY);
  await f.db.update(schema.issues).set({ updatedAt: old }).where(eq(schema.issues.id, quiet.id));
  await f.db.update(schema.issueActivity).set({ createdAt: old }).where(eq(schema.issueActivity.issueId, quiet.id));
  await f.db
    .update(schema.issues)
    .set({ updatedAt: new Date(NINE.getTime() - HOUR) })
    .where(eq(schema.issues.id, moving.id));
  await f.db
    .update(schema.issueActivity)
    .set({ createdAt: new Date(NINE.getTime() - HOUR) })
    .where(eq(schema.issueActivity.issueId, moving.id));
  const goal = await createGoal(deps(), f.owner.id, f.org.id, f.agent.id, { title: "Reply to leads within a day" });
  const readAt = new Date(NINE.getTime() - 2 * HOUR);
  await f.db
    .update(schema.agentGoals)
    .set({ state: "drift", reading: "3 leads waiting 2 days", readAt })
    .where(eq(schema.agentGoals.id, goal.id));

  const card = await cardOf(await post());
  expect(card.moreRows?.filter((r) => r.kind === "quiet" || r.kind === "drift")).toEqual([
    {
      id: `quiet:${quiet.id}`,
      kind: "quiet",
      issueId: quiet.id,
      number: quiet.number,
      title: "Send Acme the proposal",
      days: 4,
      agentId: f.agent.id,
    },
    {
      id: `drift:${goal.id}:${readAt.getTime()}`,
      kind: "drift",
      agentId: f.agent.id,
      goalId: goal.id,
      title: "Reply to leads within a day",
      reading: "3 leads waiting 2 days",
    },
  ]);
  // The next day, with nothing new, no card: both were said.
  expect(await post(new Date(NINE.getTime() + DAY))).toBeNull();
});
