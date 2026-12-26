import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup } from "@testing-library/react";
import { arrivals } from "@/components/kepler-cursor/arrivals";
import { findRows, inSight, RUN, waitForCursor } from "@/components/kepler-cursor/runner";
import { NAV_ID } from "@/components/NavDrawer";
import { createFakeApi, KEPLER_ID, ORG_ID, seedState, withRightHand } from "./fake-api";
import { renderApp, settle } from "./render";

describe("Kepler cursor lifecycle", () => {
  const tick = (ms: number) =>
    act(async () => {
      await Bun.sleep(ms);
    });
  afterEach(async () => {
    cleanup();
    await tick(RUN.settleMs + 150);
    arrivals.reset();
  });

  async function start(id: string) {
    const state = withRightHand(seedState({ agents: [] }));
    await renderApp(`/org/${ORG_ID}/dm/agent/${KEPLER_ID}`, { api: createFakeApi(state) });
    await settle(8);
    const nav = document.getElementById(NAV_ID)!;
    const row = document.createElement("div");
    row.dataset.agentRow = id;
    nav.append(row);
    (nav.querySelector(".sidebar__scroll") ?? nav).getBoundingClientRect = () => new DOMRect(0, 0, 250, 700);
    row.getBoundingClientRect = () => new DOMRect(20, 40, 120, 32);
    expect(inSight(nav, findRows(nav, "agent", [id]))).toBe(true);
    expect(document.querySelector(".kepler-cursor")).toBeTruthy();
    await act(async () => arrivals.add({ agentIds: [id], channelIds: [] }));
    expect(arrivals.get().waiting).toBeNull();
    expect(arrivals.get().busy).toBe(true);
  }

  test("unmount during settle cannot release a newer arrival", async () => {
    await start("old");
    cleanup();
    await act(async () => arrivals.add({ agentIds: ["next"], channelIds: [] }));
    await tick(RUN.settleMs + 250);
    expect(arrivals.get().busy).toBe(true);
    expect(arrivals.owns("next")).toBe(true);
    expect(arrivals.get().waiting?.agentIds).toEqual(["next"]);
  });

  test("unmount during visible cursor movement drains callbacks with DOM attached", async () => {
    const media = window.matchMedia.bind(window);
    const motion = spyOn(window, "matchMedia").mockImplementation((q) =>
      media(q.includes("prefers-reduced-motion") ? "not all" : q),
    );
    try {
      await start("moving");
      await tick(RUN.settleMs - 100);
      expect(window.matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(false);
      await tick(165);
      const cursor = document.querySelector(".kepler-cursor")!;
      expect(cursor.getAttribute("data-shown")).toBe("true");
      expect(arrivals.get().busy).toBe(true);
      const pointer = cursor.querySelector("span")!;
      const from = pointer.style.transform;
      await tick(70);
      expect(pointer.style.transform).not.toBe(from);
      cleanup();
      const last = pointer.style.transform;
      expect(cursor.isConnected).toBe(false);
      await tick(2000);
      expect(pointer.style.transform).toBe(last);
      expect(arrivals.get().busy).toBe(false);
      expect(arrivals.owns("moving")).toBe(false);
      expect(document.querySelector(".kepler-cursor")).toBeNull();
    } finally {
      motion.mockRestore();
    }
  });

  test("a moving arrival can be replaced without unmounting the cursor", async () => {
    const media = window.matchMedia.bind(window);
    const motion = spyOn(window, "matchMedia").mockImplementation((q) =>
      media(q.includes("prefers-reduced-motion") ? "not all" : q),
    );
    try {
      await start("first");
      const cursor = document.querySelector(".kepler-cursor")!;
      const pointer = cursor.querySelector("span")!;
      await tick(RUN.settleMs + 65);
      expect(cursor.getAttribute("data-shown")).toBe("true");
      const from = pointer.style.transform;
      await tick(70);
      expect(pointer.style.transform).not.toBe(from);
      expect(arrivals.owns("first")).toBe(true);

      const nav = document.getElementById(NAV_ID)!;
      const next = document.createElement("div");
      next.dataset.agentRow = "second";
      next.getBoundingClientRect = () => new DOMRect(20, 100, 120, 32);
      nav.append(next);
      expect(inSight(nav, findRows(nav, "agent", ["second"]))).toBe(true);

      // No cleanup or second renderApp between arrivals.
      await act(async () => arrivals.add({ agentIds: ["second"], channelIds: [] }));
      await settle(4);
      expect(document.querySelector(".kepler-cursor")).toBe(cursor);
      expect(cursor.isConnected).toBe(true);
      expect(arrivals.get().waiting).toBeNull();
      expect(arrivals.get().busy).toBe(true);
      expect(arrivals.owns("first")).toBe(false);
      expect(arrivals.owns("second")).toBe(true);
      expect(cursor.getAttribute("data-shown")).toBeNull();

      // Frames from the displaced arrival must not move the same node during settle.
      const resting = pointer.style.transform;
      await tick(70);
      expect(pointer.style.transform).toBe(resting);
      await tick(RUN.settleMs - 70 + 65);
      expect(document.querySelector(".kepler-cursor")).toBe(cursor);
      expect(cursor.querySelector("span")).toBe(pointer);
      expect(cursor.getAttribute("data-shown")).toBe("true");
      expect(arrivals.get().busy).toBe(true);
      expect(arrivals.owns("second")).toBe(true);
      const secondFrom = pointer.style.transform;
      await tick(70);
      expect(pointer.style.transform).not.toBe(secondFrom);

      // Allow the replacement to finish naturally. Fail if it stays busy.
      const until = performance.now() + RUN.capMs + 2000;
      while (arrivals.get().busy && performance.now() < until) await tick(50);
      expect(arrivals.get().busy).toBe(false);
      expect(arrivals.owns("second")).toBe(false);
      expect(arrivals.get().waiting).toBeNull();
      expect(cursor.getAttribute("data-shown")).toBeNull();
      expect(document.querySelector(".kepler-cursor")).toBe(cursor);
    } finally {
      motion.mockRestore();
    }
  });
});

// Observe real timers and the particular signal. Count cleanup as well as
// fulfillment: Promise.then alone cannot detect a second call to resolve.
async function observe(
  run: (
    c: AbortController,
    start: (ms: number) => {
      done: Promise<void>;
      fireAgain: () => void;
    },
    check: (starts: number, finishes: number) => void,
  ) => Promise<void>,
) {
  const c = new AbortController();
  const add = spyOn(c.signal, "addEventListener");
  const remove = spyOn(c.signal, "removeEventListener");
  const schedule = spyOn(globalThis, "setTimeout");
  const cancel = spyOn(globalThis, "clearTimeout");
  const handles: unknown[] = [];
  let resolved = 0;
  function start(ms: number) {
    const index = schedule.mock.calls.length;
    const done = waitForCursor(ms, c.signal).then(() => {
      resolved++;
    });
    const callback = schedule.mock.calls[index]?.[0];
    const result = schedule.mock.results[index];
    if (callback && result?.type === "return") handles.push(result.value);
    return {
      done,
      fireAgain() {
        if (typeof callback !== "function") throw new Error("Expected a timer callback");
        (callback as () => void)();
      },
    };
  }
  function check(starts: number, finishes: number) {
    expect(handles).toHaveLength(starts);
    expect(add.mock.calls).toHaveLength(starts);
    expect(remove.mock.calls).toHaveLength(finishes);
    expect(resolved).toBe(finishes);
    for (let i = 0; i < finishes; i++) {
      const registration = add.mock.calls[i]!;
      expect(registration[0]).toBe("abort");
      expect(remove.mock.calls[i]![0]).toBe("abort");
      expect(remove.mock.calls[i]![1]).toBe(registration[1]);
      expect(cancel.mock.calls.filter(([handle]) => handle === handles[i])).toHaveLength(1);
    }
  }
  try {
    await run(c, start, check);
  } finally {
    c.abort();
    cancel.mockRestore();
    schedule.mockRestore();
    remove.mockRestore();
    add.mockRestore();
  }
}

test("normal completion detaches the listener before any abort", () =>
  observe(async (c, start, check) => {
    const wait = start(5);
    check(1, 0);
    await wait.done;
    expect(c.signal.aborted).toBe(false);
    check(1, 1);
  }));

test("an already aborted signal resolves without scheduling or subscribing", async () => {
  const c = new AbortController();
  c.abort();
  const add = spyOn(c.signal, "addEventListener");
  const schedule = spyOn(globalThis, "setTimeout");
  try {
    const before = schedule.mock.calls.length;
    const done = waitForCursor(60_000, c.signal);
    expect(schedule.mock.calls).toHaveLength(before);
    expect(add.mock.calls).toHaveLength(0);
    expect(await done).toBeUndefined();
  } finally {
    schedule.mockRestore();
    add.mockRestore();
  }
});

test("abort during a wait cancels its timer and ignores a stale callback", () =>
  observe(async (c, start, check) => {
    const wait = start(60_000);
    check(1, 0);
    c.abort();
    await wait.done;
    check(1, 1);
    wait.fireAgain();
    check(1, 1);
  }));

test("abort after expiry does not perform cleanup twice", () =>
  observe(async (c, start, check) => {
    await start(5).done;
    check(1, 1);
    c.abort();
    check(1, 1);
  }));

test("repeated waits on one live signal release each subscription before the next", () =>
  observe(async (c, start, check) => {
    for (let i = 1; i <= 20; i++) {
      await start(5).done;
      check(i, i);
    }
    c.abort();
    check(20, 20);
  }));
