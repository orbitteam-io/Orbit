import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import {
  createCalendarEvent,
  createIssue,
  FLYBY_MEETING_AHEAD_MS,
  FLYBY_QUIET,
  FLYBY_QUIET_AFTER_MS,
  flybyBrief,
  flybyChanges,
  setFlyby,
} from "../src";
import { type Fixture, setup } from "./fixtures";
import { fire, minutesFromNow } from "./routine-fixtures";

// What is coming and what stopped (ADR 0276, addendum of 2026-12-07): meetings and quiet tasks, read with no model.

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as unknown as Fixture;
});

const deps = () => ({ db: f.db, pubsub: f.pubsub });
const hours = (h: number) => new Date(Date.now() + h * 3600_000);

async function meeting(title: string, startsInHours: number, extra: Record<string, unknown> = {}) {
  return createCalendarEvent(deps(), f.owner.id, f.org.id, {
    title,
    start: hours(startsInHours).toISOString(),
    end: hours(startsInHours + 0.5).toISOString(),
    participants: [],
    ...extra,
  });
}

test("a meeting the agent is part of shows once, as it comes into view", async () => {
  f = await setup();
  await setFlyby(deps(), f.owner.id, f.org.id, f.agent.id, { on: true, cadence: "thrice" });
  const [routine] = await f.db.select().from(schema.routines).where(eq(schema.routines.agentId, f.agent.id));
  if (!routine) throw new Error("no fly-by");

  // In its channel, as an attendee, and one it has no part in.
  await meeting("Acme renewal call", 2, { channelId: f.general.id });
  await meeting("Board prep", 3, { participants: [{ type: "agent", id: f.agent.id }] });
  await meeting("Dentist", 1);
  // Past its window: the next slots see it.
  await meeting("Quarterly review", 30, { participants: [{ type: "agent", id: f.agent.id }] });

  const first = await fire(f, routine.id, minutesFromNow(1), "schedule");
  expect(first.agentRunId).not.toBeNull();
  const changes = (first.event as { changes: { kind: string; label: string; at?: string }[] }).changes;
  expect(changes.filter((c) => c.kind === "meeting").map((c) => c.label)).toEqual(["Acme renewal call", "Board prep"]);
  expect(changes.every((c) => c.kind !== "meeting" || typeof c.at === "string")).toBe(true);

  await f.db.update(schema.agentRuns).set({ status: "done" });
  // Seen: the next look passes quiet.
  expect(await fire(f, routine.id, minutesFromNow(2), "schedule")).toMatchObject({ code: FLYBY_QUIET });
});

test("the window: what came into view since the last look, never what already started", async () => {
  f = await setup();
  await meeting("Standup", 4, { participants: [{ type: "agent", id: f.agent.id }] });
  await meeting("Late sync", 7, { participants: [{ type: "agent", id: f.agent.id }] });
  const ahead = FLYBY_MEETING_AHEAD_MS.thrice;
  const now = new Date();
  // A first look sees the whole window.
  const firstLook = await flybyChanges(f.db, f.org.id, f.agent.id, now, now, {
    meetingAheadMs: ahead,
    firstLook: true,
  });
  expect(firstLook.filter((c) => c.kind === "meeting").map((c) => c.label)).toEqual(["Standup"]);
  // Looked 4 hours ago: only what entered since (after 2 h from now).
  const later = await flybyChanges(f.db, f.org.id, f.agent.id, hours(-4), now, { meetingAheadMs: ahead });
  expect(later.filter((c) => c.kind === "meeting").map((c) => c.label)).toEqual(["Standup"]);
  // Looked an hour ago: Standup was already in view then.
  const recent = await flybyChanges(f.db, f.org.id, f.agent.id, hours(-1), now, { meetingAheadMs: ahead });
  expect(recent.filter((c) => c.kind === "meeting")).toEqual([]);
});

test("an open task of its own with no move for three days goes quiet once; a done one never", async () => {
  f = await setup();
  const agent = { type: "agent" as const, id: f.agent.id };
  const person = { type: "person" as const, userId: f.owner.id };
  const stale = await createIssue(deps(), person, f.org.id, { title: "Send Acme the proposal", assignees: [agent] });
  const done = await createIssue(deps(), person, f.org.id, { title: "Old thing", assignees: [agent] });
  await f.db.update(schema.issues).set({ status: "done" }).where(eq(schema.issues.id, done.id));
  const fresh = await createIssue(deps(), person, f.org.id, { title: "New thing", assignees: [agent] });
  const before = new Date(Date.now() - FLYBY_QUIET_AFTER_MS - 3600_000);
  for (const id of [stale.id, done.id]) {
    await f.db.update(schema.issues).set({ updatedAt: before }).where(eq(schema.issues.id, id));
    await f.db.update(schema.issueActivity).set({ createdAt: before }).where(eq(schema.issueActivity.issueId, id));
  }
  expect(fresh.id).toBeTruthy();

  const now = new Date();
  const quiet = (r: Awaited<ReturnType<typeof flybyChanges>>) =>
    r.filter((c) => c.kind === "quiet").map((c) => c.label);
  // A first look, or one from before it crossed, sees it.
  expect(quiet(await flybyChanges(f.db, f.org.id, f.agent.id, now, now, { firstLook: true }))).toEqual([
    `#${stale.number} Send Acme the proposal`,
  ]);
  expect(quiet(await flybyChanges(f.db, f.org.id, f.agent.id, hours(-2), now))).toEqual([
    `#${stale.number} Send Acme the proposal`,
  ]);
  // A look after it crossed has seen it already.
  expect(quiet(await flybyChanges(f.db, f.org.id, f.agent.id, hours(-0.5), now))).toEqual([]);
});

test("the brief tells the run to prepare meetings and unstick quiet tasks, as data", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  const text = flybyBrief(
    {
      type: "flyby",
      since: "2026-12-07T08:00:00Z",
      changes: [
        { kind: "meeting", label: "Acme renewal call", count: 1, at: "2026-12-07T14:00:00Z" },
        { kind: "quiet", label: "#12 Send Acme the proposal", count: 1, at: "2026-12-03T10:00:00Z" },
      ],
    },
    [],
    "needs",
    "Ana",
    "UTC",
    now,
  );
  expect(text).toContain("meeting coming up: Acme renewal call");
  expect(text).toContain("your task went quiet, no move: #12 Send Acme the proposal");
  expect(text).toContain("Before each meeting coming up, prepare");
  expect(text).toContain("A task of yours with no move for days is stalled");
});
