import { expect, test } from "bun:test";
import { workerActivity } from "../src/worker-activity";

function latch() {
  let release!: () => void;
  const wait = new Promise<void>((done) => {
    release = done;
  });
  return { release, wait };
}

test("stop blocks late wakeups and waits for boot work, periodic work and handlers", async () => {
  const activity = workerActivity();
  const boot = latch();
  const tick = latch();
  const handlers = latch();
  const started: string[] = [];
  const a = activity.run(async () => {
    started.push("boot");
    await boot.wait;
  });
  const b = activity.run(async () => {
    started.push("tick");
    await tick.wait;
    await activity.run(async () => started.push("again"));
  });
  activity.stop();
  activity.stop();
  expect(activity.stopped()).toBe(true);
  let handed = 0;
  const drain = activity.drain(() => handlers.wait, latch().wait).then(() => ++handed);
  await activity.run(async () => started.push("late"));
  handlers.release();
  tick.release();
  await b;
  expect(handed).toBe(0);
  boot.release();
  await a;
  expect(await drain).toBe(1);
  expect(started).toEqual(["boot", "tick"]);
});

test("a deadline never hands outstanding leases back, even if the work finishes later", async () => {
  const activity = workerActivity();
  const waiting = latch();
  const deadline = latch();
  await expect(activity.drain(async () => {}, deadline.wait)).rejects.toThrow("Stop workers");
  const job = activity.run(() => waiting.wait);
  activity.stop();
  let handed = 0;
  const drain = activity.drain(async () => {}, deadline.wait).then(() => ++handed);
  deadline.release();
  await expect(drain).rejects.toThrow("deadline");
  waiting.release();
  await job;
  await Promise.resolve();
  expect(handed).toBe(0);
});

test("an interrupted callback or failed claim cannot acknowledge a clean drain", async () => {
  const activity = workerActivity();
  const waiting = latch();
  const job = activity.run(async () => {
    await waiting.wait;
    throw new Error("lease still outstanding");
  });
  activity.stop();
  const drain = activity.drain(async () => {}, latch().wait);
  const failures = Promise.allSettled([job, drain]);
  waiting.release();
  const [callback, result] = await failures;
  expect(callback.status).toBe("rejected");
  expect(result.status).toBe("rejected");
  if (callback.status === "rejected") expect(String(callback.reason)).toContain("lease still outstanding");
  if (result.status === "rejected") expect(String(result.reason)).toContain("callback failed");
  await expect(
    activity.drain(async () => {
      throw new Error("claim failure");
    }, latch().wait),
  ).rejects.toThrow("claim failure");
});
