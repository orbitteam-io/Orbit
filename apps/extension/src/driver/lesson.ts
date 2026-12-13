import { type Control, isControl, LESSON_MS, MAX_STEPS } from "../lesson";
import { callOf } from "./page";

/**
 * Runs in the top page, in its own isolated world. Retain only the kind of control.
 * No labels, selectors, URLs, events, input values, coordinates or screenshots leave the page.
 * One session never follows a navigation. A lost panel or worker stops the listener too.
 */
export function observeControls(command: "start" | "read" | "stop", max: number, ttl: number) {
  const key = Symbol.for("orbit.lesson");
  const local = window as unknown as Record<symbol, { read: (stop: boolean) => { steps: Control[]; done: boolean } }>;
  if (command !== "start") return local[key]?.read(command === "stop") ?? null;
  local[key]?.read(true);
  if (document.hidden) return null;

  let done = false;
  let heartbeat = Date.now();
  const until = heartbeat + ttl;
  const steps: Control[] = [];
  const controller = new AbortController();
  const end = () => {
    if (done) return;
    controller.abort();
    clearInterval(timer);
    done = true;
    // Give the worker one final read, then erase orphaned data even if the worker disappeared.
    const session = local[key];
    setTimeout(() => {
      if (local[key] === session) delete local[key];
    }, 3000);
  };
  const expired = () => document.hidden || Date.now() >= until || Date.now() - heartbeat > 3000;
  const timer = setInterval(() => {
    if (expired()) end();
  }, 1000);

  const handler = (e: MouseEvent) => {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    if (expired()) return end();
    // The selector is fixed. In particular we do not watch text fields or keyboard events.
    const node = e.target.closest(
      'button,a[href],summary,select,input[type="radio"],input[type="checkbox"],[role="tab"],[role="menuitem"],[role="button"],[role="link"],[role="option"],[role="switch"],[role="checkbox"]',
    );
    if (!node || e.target.closest('textarea,[contenteditable],input:not([type="checkbox"]):not([type="radio"])'))
      return;
    if (node.matches("a,[role=link]")) steps.push("link");
    else if (node.matches("[role=tab]")) steps.push("tab");
    else if (node.matches("summary,[role=menuitem]")) steps.push("menu");
    else if (node.matches("select,[role=option]")) steps.push("option");
    else if (node.matches("input,[role=switch],[role=checkbox]")) steps.push("toggle");
    else steps.push("button");
    if (steps.length >= max) end();
  };
  const options = { signal: controller.signal, capture: true, passive: true };
  document.addEventListener("click", handler, options);
  document.addEventListener("visibilitychange", end, options);
  window.addEventListener("pagehide", end, options);
  local[key] = {
    read(stop) {
      if (stop || expired()) end();
      heartbeat = Date.now();
      if (done) delete local[key];
      return { steps: [...steps], done };
    },
  };
  return local[key].read(false);
}

/** Never attach here. This uses only the existing share and its debugger session. */
export async function lessonWorld(tabId: number) {
  const send = (method: string, params?: Record<string, unknown>) =>
    chrome.debugger.sendCommand({ tabId }, method, params);
  const tree = (await send("Page.getFrameTree")) as { frameTree: { frame: { id: string } } };
  const { executionContextId } = (await send("Page.createIsolatedWorld", {
    frameId: tree.frameTree.frame.id,
    worldName: "orbit.teach",
    grantUniveralAccess: false,
  })) as { executionContextId: number };
  return async (command: "start" | "read" | "stop") => {
    const response = (await send("Runtime.evaluate", {
      expression: callOf(observeControls, command, MAX_STEPS, LESSON_MS),
      contextId: executionContextId,
      returnByValue: true,
    })) as { result?: { value?: { steps?: unknown; done?: unknown } } };
    const value = response.result?.value;
    if (
      !value ||
      !Array.isArray(value.steps) ||
      value.steps.length > MAX_STEPS ||
      !value.steps.every(isControl) ||
      typeof value.done !== "boolean"
    )
      throw new Error("Lesson ended");
    return { steps: value.steps, done: value.done };
  };
}
