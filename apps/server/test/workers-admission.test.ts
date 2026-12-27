import { afterAll, beforeAll, expect, test } from "bun:test";
import { createMemoryPubSub } from "@cyryx-orbit/adapters";
import type { Database } from "@cyryx-orbit/db";
import { createTestDatabase } from "@cyryx-orbit/db/testing";
import { enqueue } from "@cyryx-orbit/engine";
import { createLogger } from "../src/logger";
import { type BootTask, runBootTasks, startWorkers, WAKE_TOPIC } from "../src/workers";

let db: Database;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await createTestDatabase());
});
afterAll(() => close());

const log = createLogger("error");

function gate() {
  const allowed = new Set<string>();
  const denied = new Set<string>();
  let active = 0;
  return {
    allowed,
    denied,
    active: () => active,
    beginTick(name: string) {
      if (!allowed.has(name)) {
        denied.add(name);
        return false;
      }
      active++;
      return true;
    },
    endTick() {
      active--;
    },
  };
}

function latch() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, wait };
}

test("a close during boot keeps only the unstarted tasks for the same process", async () => {
  const admission = gate();
  const deps = { db, log, admission, role: "worker" as const };
  const ran: string[] = [];
  const tasks: BootTask[] = [
    {
      name: "first",
      run: async () => {
        ran.push("first");
        admission.allowed.clear();
      },
    },
    { name: "second", run: async () => ran.push("second") },
  ];
  expect(await runBootTasks(deps, tasks)).toEqual(tasks);
  expect(ran).toEqual([]);
  admission.allowed.add("bootTasks");
  const pending = await runBootTasks(deps, tasks);
  expect(pending).toEqual(tasks.slice(1));
  expect(ran).toEqual(["first"]);
  expect(admission.active()).toBe(0);
  admission.allowed.add("bootTasks");
  await runBootTasks(deps, pending ?? []);
  expect(ran).toEqual(["first", "second"]);
  expect(admission.active()).toBe(0);
});

test("a deferred periodic callback runs on resume and is tracked until it settles", async () => {
  const admission = gate();
  const began = latch();
  const held = latch();
  let calls = 0;
  const workers = startWorkers({
    db,
    log,
    admission,
    handlers: {},
    pubsub: createMemoryPubSub(),
    whatsapp: {
      async tick() {
        calls++;
        admission.allowed.clear();
        began.release();
        await held.wait;
        return 0;
      },
      async stop() {},
    },
  });
  try {
    expect(admission.denied.has("whatsappPoll")).toBe(true);
    expect(calls).toBe(0);
    expect(admission.active()).toBe(0);
    admission.allowed.add("whatsappPoll");
    await began.wait;
    expect(calls).toBe(1);
    expect(admission.active()).toBe(1);
  } finally {
    workers.stop();
    held.release();
    await workers.drain(latch().wait);
  }
  expect(admission.active()).toBe(0);
  expect(calls).toBe(1);
});

test("outbox claims, handlers and broadcasts stay counted until done and respect the seal", async () => {
  const admission = gate();
  const began = latch();
  const held = latch();
  let calls = 0;
  let broadcasts = 0;
  const pubsub = createMemoryPubSub();
  const off = pubsub.subscribe(WAKE_TOPIC, () => {
    broadcasts++;
  });
  await enqueue(db, { orgId: null, kind: "test.drain", payload: {} });
  const workers = startWorkers({
    db,
    log,
    admission,
    pubsub,
    handlers: {
      "test.drain": async () => {
        calls++;
        began.release();
        await held.wait;
      },
    },
  });
  try {
    workers.wakeAll();
    expect(broadcasts).toBe(0);
    expect(admission.active()).toBe(0);
    admission.allowed.add("outbox");
    workers.wakeAll();
    expect(admission.active()).toBeGreaterThan(0);
    await began.wait;
    expect(broadcasts).toBe(1);
    admission.allowed.clear();
    workers.wake();
    workers.wakeAll();
    await pubsub.publish(WAKE_TOPIC, { type: "wake" });
    expect(broadcasts).toBe(2);
    expect(admission.active()).toBeGreaterThan(0);
    expect(calls).toBe(1);
  } finally {
    workers.stop();
    held.release();
    await workers.drain(latch().wait);
    off();
  }
  expect(calls).toBe(1);
  expect(admission.active()).toBe(0);
});
