import { expect, test } from "bun:test";
import { DrainAdmission } from "../src/drain-admission";

const upgrade = () => new Request("http://127.0.0.1/api/ws", { headers: { upgrade: "websocket" } });
const post = () => new Request("http://127.0.0.1/api/app/jobs", { method: "POST" });
function waitPoint() {
  let release!: () => void;
  const done = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, done };
}

function fixture() {
  let marker = "open";
  const app = { pendingRequests: 0, pendingWebSockets: 0 };
  const operator = { pendingRequests: 0, pendingWebSockets: 0 };
  const gate = new DrainAdmission(() => marker);
  gate.observe(app, operator);
  const set = (next: string) => {
    marker = next;
    return gate.snapshot();
  };
  return { app, gate, operator, set };
}

test("a request admitted before closure finishes, and a response body still blocks on either listener", async () => {
  const { app, gate, operator, set } = fixture();
  const wait = waitPoint();
  const active = gate.accept(post(), async () => {
    await wait.done;
    return new Response("done");
  });
  const closed = set("closed");
  expect(closed).toMatchObject({ handlers: 1, listenerIdle: false });
  const unexpected = () => {
    throw new Error("should not reach dispatch");
  };
  for (const req of [post(), upgrade(), new Request("http://127.0.0.1/data")]) {
    expect((await gate.accept(req, unexpected)).status).toBe(503);
  }
  expect((await gate.accept(post(), unexpected, false)).status).toBe(503);
  const health = new Request("http://127.0.0.1/api/health");
  expect(await (await gate.accept(health, () => new Response("probe"))).text()).toBe("probe");
  expect((await gate.accept(health, unexpected, false)).status).toBe(503);
  app.pendingRequests = 1;
  wait.release();
  expect(await (await active).text()).toBe("done");
  expect(gate.snapshot()).toMatchObject({ handlers: 0, listenerIdle: false, rejected: 5 });
  app.pendingRequests = 0;
  operator.pendingRequests = 1;
  expect(gate.snapshot().listenerIdle).toBe(false);
  operator.pendingRequests = 0;
  expect(gate.snapshot().listenerIdle).toBe(true);
});

test("async authentication, successful upgrade before open, and close before a message resolves", async () => {
  const { gate, set } = fixture();
  const auth = waitPoint();
  const pending = gate.accept(upgrade(), async () => {
    await auth.done;
    return undefined;
  });
  expect(set("closed")).toMatchObject({ handlers: 1, upgrades: 1, listenerIdle: false });
  auth.release();
  expect(await pending).toBeUndefined();
  expect(gate.snapshot()).toMatchObject({
    handlers: 0,
    upgrades: 0,
    completedUpgrades: 1,
    opens: 0,
    listenerIdle: false,
  });
  const socket = {};
  await gate.event("open", socket, async () => {});
  expect(gate.snapshot()).toMatchObject({ sockets: 1, listenerIdle: false });
  const message = waitPoint();
  const active = gate.event("message", socket, () => message.done);
  const close = waitPoint();
  const closing = gate.event("close", socket, () => close.done);
  expect(gate.snapshot()).toMatchObject({ sockets: 1, callbacks: 2, listenerIdle: false });
  close.release();
  await closing;
  expect(gate.snapshot()).toMatchObject({ sockets: 0, callbacks: 1, listenerIdle: false });
  message.release();
  await active;
  expect(gate.snapshot()).toMatchObject({ callbacks: 0, opens: 1, closes: 1, listenerIdle: true });
});

test("open before upgrade resolution, even if the peer already closed", async () => {
  const { gate, set } = fixture();
  const wait = waitPoint();
  const socket = {};
  const pending = gate.accept(upgrade(), async () => {
    await wait.done;
    return undefined;
  });
  await gate.event("open", socket, async () => {});
  await gate.event("close", socket, async () => {});
  expect(set("closed")).toMatchObject({ opens: 1, closes: 1, completedUpgrades: 0, listenerIdle: false });
  wait.release();
  await pending;
  expect(gate.snapshot().listenerIdle).toBe(true);
});

test("failed upgrade is a normal HTTP response; stale markers and a stop cannot reopen admission", async () => {
  const { gate, app, set } = fixture();
  expect((await gate.accept(upgrade(), () => new Response(null, { status: 400 }))).status).toBe(400);
  const first = set("closed");
  expect(first).toMatchObject({ listenerIdle: true, completedUpgrades: 0 });
  expect(set("open").phase).toBe("closed");
  expect(set("resume:" + first.epoch).phase).toBe("open");
  const second = set("closed");
  expect(second.epoch).not.toBe(first.epoch);
  expect(set("resume:" + first.epoch).phase).toBe("closed");
  expect(gate.requestStop()).toBe(false);
  expect(set("resume:" + second.epoch).phase).toBe("closed");
  app.pendingWebSockets = 1;
  expect(set("seal:" + second.epoch)).toMatchObject({ phase: "closed", listenerIdle: false });
  expect(gate.requestStop()).toBe(false);
  expect(set("open").phase).toBe("closed");
  app.pendingWebSockets = 0;
  expect(gate.requestStop()).toBe(false);
  expect(set("seal:" + second.epoch).phase).toBe("sealed");
  expect(set("open").phase).toBe("sealed");
  expect(gate.requestStop()).toBe(false);
  set("seal:" + second.epoch);
  expect(gate.requestStop()).toBe(true);
});

test("lost evidence and unobserved listeners never authorize shutdown", () => {
  const gate = new DrainAdmission(() => "closed");
  expect(gate.snapshot().listenerIdle).toBe(false);
  const lab = fixture();
  lab.gate.evidenceLost();
  const state = lab.gate.snapshot();
  expect(state).toMatchObject({ faults: 1, phase: "closed", listenerIdle: false });
  lab.set("seal:" + state.epoch);
  expect(lab.gate.requestStop()).toBe(false);
});

test("a seal cannot race a producer or late socket task, and the sealed outbox cannot start a claim", async () => {
  const { gate, set } = fixture();
  const wait = waitPoint();
  expect(gate.beginTick("routines")).toBe(true);
  const work = gate.track(wait.done);
  const closed = set("closed");
  expect(gate.beginTick("notifications")).toBe(false);
  expect(gate.beginTick("outbox")).toBe(true);
  gate.endTick();
  const marker = "seal:" + closed.epoch;
  expect(set(marker)).toMatchObject({ phase: "closed", runningTicks: 1, background: 1, heldNotifications: 1 });
  gate.endTick();
  expect(gate.snapshot()).toMatchObject({ phase: "closed", listenerIdle: false });
  wait.release();
  await work;
  expect(gate.snapshot()).toMatchObject({ phase: "sealed", listenerIdle: true });
  expect(gate.beginTick("outbox")).toBe(false);
  expect(gate.requestStop()).toBe(true);
});

test("a failed dispatch releases its permit without shutting a healthy server", async () => {
  const { gate, set } = fixture();
  await expect(
    gate.accept(post(), async () => {
      throw new Error("handler");
    }),
  ).rejects.toThrow("handler");
  expect(gate.snapshot()).toMatchObject({ phase: "open", faults: 0, handlers: 0 });
  expect(await gate.track(Promise.reject(new Error("late"))).catch(() => false)).toBe(false);
  expect(set("closed")).toMatchObject({ listenerIdle: true, background: 0 });
});

test("a WhatsApp poll outliving its claim prevents sealing until the last key finishes", () => {
  let marker = "open";
  let polling = 0;
  const gate = new DrainAdmission(() => marker);
  gate.observe({ pendingRequests: 0, pendingWebSockets: 0 }, null, () => polling);
  expect(gate.beginTick("whatsappPoll")).toBe(true);
  marker = "closed";
  const { epoch } = gate.snapshot();
  marker = "seal:" + epoch;
  expect(gate.snapshot()).toMatchObject({ phase: "closed", runningTicks: 1, listenerIdle: false });
  polling = 2;
  gate.endTick();
  expect(gate.snapshot()).toMatchObject({ phase: "closed", native: { whatsappPolls: 2 }, listenerIdle: false });
  polling--;
  expect(gate.beginTick("whatsappPoll")).toBe(false);
  expect(gate.requestStop()).toBe(false);
  polling--;
  expect(gate.snapshot()).toMatchObject({ phase: "sealed", native: { whatsappPolls: 0 }, listenerIdle: true });
  expect(gate.requestStop()).toBe(true);
});
