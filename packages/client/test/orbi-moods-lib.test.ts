import { expect, test } from "bun:test";
import { createOrbiMoods, type OrbiMood, TASK_SECONDS } from "../src/lib/orbi-moods";

function setup() {
  let t = 0;
  const played: [string, OrbiMood][] = [];
  const moods = createOrbiMoods(
    (id, mood) => played.push([id, mood]),
    () => t,
  );
  return { moods, played, at: (s: number) => (t = s * 1000) };
}

const run = (runId: string, status: string, extra: Record<string, unknown> = {}) => ({
  type: "agent.run",
  runId,
  agentId: "a1",
  status,
  ...extra,
});

test("a task that worked a while is celebrated when it ends; a quick reply is not", () => {
  const { moods, played, at } = setup();
  moods.onEvent(run("quick", "running"));
  at(3);
  moods.onEvent(run("quick", "done"));
  expect(played).toEqual([]);
  moods.onEvent(run("long", "running"));
  at(3 + TASK_SECONDS);
  // A second "running" (a resumed turn) keeps the first start.
  moods.onEvent(run("long", "running"));
  moods.onEvent(run("long", "done"));
  expect(played).toEqual([["a1", "done"]]);
});

test("a failed run is a sad moment; a routine's run, out of sight, is none", () => {
  const { moods, played } = setup();
  moods.onEvent(run("r1", "failed"));
  moods.onEvent(run("r2", "failed", { background: true }));
  moods.onEvent(run("r3", "waiting_approval"));
  moods.onEvent({ type: "agent.work", runId: "r4", agentId: "a1", status: "failed" });
  expect(played).toEqual([["a1", "failed"]]);
});

test("one approval is one glad face, however often its event is heard", () => {
  const { moods, played } = setup();
  moods.approved("a2", "ap1");
  moods.approved("a2", "ap1");
  moods.approved(null, "ap2");
  moods.approved("a3");
  expect(played).toEqual([
    ["a2", "approved"],
    ["a3", "approved"],
  ]);
});

test("a face that throws never breaks the event it came from", () => {
  const moods = createOrbiMoods(() => {
    throw new Error("no canvas");
  });
  expect(() => moods.approved("a1", "x")).not.toThrow();
});
