import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import {
  closeRoutineRun,
  createGoal,
  createGoalToolSource,
  deleteGoal,
  FLYBY_CAPPED,
  FLYBY_QUIET,
  ForbiddenError,
  flybyChanges,
  getFlyby,
  listGoals,
  listRoutines,
  postPersonMessage,
  routineBriefOf,
  setFlyby,
  updateGoal,
  updateRoutine,
} from "../src";
import { checkInAllows } from "../src/tools/gateway";
import { addMember, type Fixture, setup } from "./fixtures";
import { agentRunRow, fire, minutesFromNow, routineDeps, routineRow } from "./routine-fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as unknown as Fixture;
});

const deps = () => ({ db: f.db, pubsub: f.pubsub });

/** Turns the agent's fly-bys on and returns its routine's id. */
async function flybysOn(settings: Parameters<typeof setFlyby>[4] = {}) {
  await setFlyby(deps(), f.owner.id, f.org.id, f.agent.id, { on: true, ...settings });
  const [row] = await f.db.select().from(schema.routines).where(eq(schema.routines.agentId, f.agent.id));
  if (!row) throw new Error("no fly-by routine");
  return row.id;
}

/** Ends a slot's run, as its agent's reply would. */
async function finish(agentRunId: string | null) {
  const run = await agentRunRow(f, agentRunId);
  await closeRoutineRun(deps(), run, { status: "done", text: "Answered the refund question." });
  await f.db.update(schema.agentRuns).set({ status: "done" }).where(eq(schema.agentRuns.id, run.id));
}

const say = (body: string) => postPersonMessage(deps(), f.owner.id, f.org.id, f.general.id, { body });

test("turning fly-bys on makes one hidden routine on weekdays; off pauses it", async () => {
  f = await setup();
  const view = await setFlyby(deps(), f.owner.id, f.org.id, f.agent.id, { on: true, cadence: "daily", cap: 4 });
  expect(view).toMatchObject({ on: true, cadence: "daily", cap: 4, tell: "needs", canManage: true, passes: [] });
  expect(view.nextAt).not.toBeNull();
  const id = await flybysOn();
  expect(await routineRow(f, id)).toMatchObject({
    cron: "0 9 * * 1-5",
    active: true,
    access: "act",
    report: "when_new",
    target: { type: "flyby", mode: "goals", cadence: "daily", cap: 4, tell: "needs" },
  });
  // Not on the Autopilot list, and not changed from there.
  expect((await listRoutines(f.db, f.owner.id, f.org.id)).map((r) => r.id)).not.toContain(id);
  await expect(updateRoutine(routineDeps(f), f.owner.id, f.org.id, id, { name: "x" })).rejects.toMatchObject({
    code: "routine.flyby_fixed",
  });

  await setFlyby(deps(), f.owner.id, f.org.id, f.agent.id, { on: false });
  expect(await routineRow(f, id)).toMatchObject({ active: false, nextRunAt: null });
  expect(await f.db.select().from(schema.routines)).toHaveLength(1);

  // Start, stop and resume are idempotent: the same hidden routine and its history are retained.
  await setFlyby(deps(), f.owner.id, f.org.id, f.agent.id, { on: false });
  await setFlyby(deps(), f.owner.id, f.org.id, f.agent.id, { on: true, mode: "check_in" });
  await setFlyby(deps(), f.owner.id, f.org.id, f.agent.id, { on: true, mode: "check_in" });
  expect(await routineRow(f, id)).toMatchObject({
    id,
    active: true,
    access: "read",
    target: { type: "flyby", mode: "check_in", tell: "needs" },
  });
  expect(await f.db.select().from(schema.routines)).toHaveLength(1);
});

test("a slot with nothing new passes quiet with no run; something new starts a run that carries it", async () => {
  f = await setup();
  const id = await flybysOn();

  const quiet = await fire(f, id, minutesFromNow(-1), "schedule");
  expect(quiet).toMatchObject({ status: "skipped", code: FLYBY_QUIET, agentRunId: null });

  await say("A customer asked about refunds");
  const busy = await fire(f, id, minutesFromNow(2), "schedule");
  expect(busy.agentRunId).not.toBeNull();
  expect(busy.event).toMatchObject({ type: "flyby", changes: [{ kind: "channel", label: "general", count: 1 }] });
  const [run] = await f.db
    .select()
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.id, busy.agentRunId ?? ""));
  const [brief] = await f.db
    .select()
    .from(schema.messages)
    .where(eq(schema.messages.id, run?.triggerMessageId ?? ""));
  expect(routineBriefOf(brief?.meta)?.flyby).toBe(true);

  // What it saw is behind it now: once its run ends, the next slot is quiet again.
  await finish(busy.agentRunId);
  expect(await fire(f, id, minutesFromNow(3), "schedule")).toMatchObject({ code: FLYBY_QUIET });

  const view = await getFlyby(deps(), f.owner.id, f.org.id, f.agent.id);
  expect(view.thinkingToday).toBe(1);
  expect(view.passes.map((p) => p.kind)).toEqual(["quiet", "acted", "quiet"]);
  expect(view.passes[1]).toMatchObject({ summary: "Answered the refund question.", told: false });
});

test("a check-in sees a failing routine without exposing its instructions", async () => {
  f = await setup();
  await f.db.insert(schema.routines).values({
    orgId: f.org.id,
    agentId: f.agent.id,
    name: "Customer digest",
    prompt: "private instructions",
    target: { type: "dm" },
    triggerType: "schedule",
    cron: "0 9 * * *",
    failuresInRow: 2,
    pausedReason: "failures",
    active: false,
  });
  const changes = await flybyChanges(f.db, f.org.id, f.agent.id, new Date(0));
  expect(changes).toContainEqual({ kind: "routine", label: "Customer digest", count: 1 });
  expect(JSON.stringify(changes)).not.toContain("private instructions");
});

test("read-only check-in mode marks its run and exposes no goal-writing tool", async () => {
  f = await setup();
  const id = await flybysOn({ mode: "check_in" });
  await say("A customer needs attention");
  const fired = await fire(f, id, minutesFromNow(1), "schedule");
  const run = await agentRunRow(f, fired.agentRunId);
  const [trigger] = await f.db.select().from(schema.messages).where(eq(schema.messages.id, run.triggerMessageId));
  expect(routineBriefOf(trigger?.meta)).toMatchObject({ flyby: true, checkIn: true });
  const source = createGoalToolSource();
  expect(
    await source.tools({
      db: f.db,
      orgId: f.org.id,
      agentId: f.agent.id,
      triggerMessageId: run.triggerMessageId,
      background: true,
    } as never),
  ).toEqual([]);
});

test("read-only check-ins admit connector reads and refuse connector writes at the gateway", () => {
  const tool = (scope: string) =>
    ({
      name: "connected_action",
      scope,
      connectionId: "00000000-0000-0000-0000-000000000001",
      inputSchema: { type: "object" },
      execute: async () => ({ content: "ok" }),
    }) as never;
  expect(checkInAllows(tool("custom:00000000-0000-0000-0000-000000000001:read"))).toBe(true);
  expect(checkInAllows(tool("custom:00000000-0000-0000-0000-000000000001:write"))).toBe(false);
});

test("the day's cap holds a scheduled slot; one run by hand still thinks", async () => {
  f = await setup();
  const id = await flybysOn({ cap: 1 });
  await say("first");
  const first = await fire(f, id, minutesFromNow(1), "schedule");
  expect(first.agentRunId).not.toBeNull();
  await finish(first.agentRunId);
  await say("second");
  expect(await fire(f, id, minutesFromNow(2), "schedule")).toMatchObject({ code: FLYBY_CAPPED, agentRunId: null });
  expect((await fire(f, id, minutesFromNow(3), "manual")).agentRunId).not.toBeNull();
});

test("goals: five at most, changed by who manages the agent, read by who sees it", async () => {
  f = await setup();
  const goal = await createGoal(deps(), f.owner.id, f.org.id, f.agent.id, {
    title: "  Every support email answered within 4 hours ",
    measure: "Oldest unanswered email",
    may: ["Reply to simple questions"],
  });
  expect(goal).toMatchObject({ title: "Every support email answered within 4 hours", state: "new", readAt: null });
  for (const n of [2, 3, 4, 5]) await createGoal(deps(), f.owner.id, f.org.id, f.agent.id, { title: `Goal ${n}` });
  await expect(createGoal(deps(), f.owner.id, f.org.id, f.agent.id, { title: "Six" })).rejects.toMatchObject({
    code: "goal.too_many",
  });
  await expect(createGoal(deps(), f.owner.id, f.org.id, f.agent.id, { title: "  " })).rejects.toMatchObject({
    code: "goal.title_required",
  });

  const member = await addMember(f.db, f.org.id, "member", "Talia");
  // Who sees the agent reads its goals but changes none of them, nor its fly-bys.
  expect(await listGoals(f.db, member.id, f.org.id, f.agent.id)).toHaveLength(5);
  await expect(createGoal(deps(), member.id, f.org.id, f.agent.id, { title: "x" })).rejects.toBeInstanceOf(
    ForbiddenError,
  );
  await expect(setFlyby(deps(), member.id, f.org.id, f.agent.id, { on: true })).rejects.toBeInstanceOf(ForbiddenError);
  expect((await getFlyby(deps(), member.id, f.org.id, f.agent.id)).canManage).toBe(false);

  // A new title clears its reading: the next fly-by reads it again.
  await f.db
    .update(schema.agentGoals)
    .set({ state: "on", reading: "38 min", readAt: new Date() })
    .where(eq(schema.agentGoals.id, goal.id));
  expect(
    await updateGoal(deps(), f.owner.id, f.org.id, f.agent.id, goal.id, { title: "Within 2 hours" }),
  ).toMatchObject({ title: "Within 2 hours", state: "new", reading: "", readAt: null });
  await deleteGoal(deps(), f.owner.id, f.org.id, f.agent.id, goal.id);
  expect(await listGoals(f.db, f.owner.id, f.org.id, f.agent.id)).toHaveLength(4);
});

test("set_goal_reading is listed only on a fly-by's run and records the agent's own goal", async () => {
  f = await setup();
  const id = await flybysOn();
  const goal = await createGoal(deps(), f.owner.id, f.org.id, f.agent.id, {
    title: "Help center covers the top questions",
  });
  await say("anything new");
  const rr = await fire(f, id, minutesFromNow(1), "schedule");
  const [run] = await f.db
    .select()
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.id, rr.agentRunId ?? ""));
  if (!run) throw new Error("no run");
  const source = createGoalToolSource();
  const ctx = (triggerMessageId: string, background: boolean) =>
    ({ db: f.db, orgId: f.org.id, agentId: f.agent.id, triggerMessageId, background }) as never;

  const plain = await say("hello");
  expect(await source.tools(ctx(plain.id, false))).toEqual([]);
  const [tool] = await source.tools(ctx(run.triggerMessageId, true));
  expect(tool?.name).toBe("set_goal_reading");

  const missing = await tool?.execute(
    { goal_id: "00000000-0000-0000-0000-000000000000", state: "drifting", reading: "x" },
    ctx(run.triggerMessageId, true),
  );
  expect(missing).toMatchObject({ isError: true });
  expect(
    await tool?.execute(
      { goal_id: goal.id, state: "drifting", reading: "2 questions   without an article" },
      ctx(run.triggerMessageId, true),
    ),
  ).toMatchObject({ content: "Recorded." });
  expect((await listGoals(f.db, f.owner.id, f.org.id, f.agent.id))[0]).toMatchObject({
    state: "drift",
    reading: "2 questions without an article",
  });
});
