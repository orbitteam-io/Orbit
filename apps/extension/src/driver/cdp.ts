import type { ChromeAnswer, ChromeCommand, ChromeImage } from "../protocol";
import { keyOf, modifiersOf } from "./keys";
import {
  callOf,
  pageChecked,
  pageFocusField,
  pageLoaded,
  pagePointOf,
  pageSelect,
  pageSnapshot,
  pageViewport,
} from "./page";
import { messageOf, type TabDriver } from "./types";

/**
 * The Chromium family's driver (ADR 0277 §1): the debugger protocol through `chrome.debugger`, so clicks and keys
 * are the browser's own trusted input, the same a person's hand makes. The page scripts run in a world of the
 * extension's own (`Page.createIsolatedWorld`), never in the page's. Runtime events stay off: a page can tell when
 * they are on.
 */

const SNAPSHOT_LINES = 4000;
const WORLD = "orbit";

interface Tab {
  context: number | null;
  mouse: { x: number; y: number };
}

const ok = (data: unknown = {}): ChromeAnswer => ({ ok: true, data });
const fail = (text: string): ChromeAnswer => ({ ok: false, text });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createCdpDriver(): TabDriver {
  const tabs = new Map<number, Tab>();

  const send = (tabId: number, method: string, params?: Record<string, unknown>) =>
    chrome.debugger.sendCommand({ tabId }, method, params) as Promise<Record<string, unknown>>;

  const stateOf = (tabId: number): Tab => {
    let t = tabs.get(tabId);
    if (!t) {
      t = { context: null, mouse: { x: 0, y: 0 } };
      tabs.set(tabId, t);
    }
    return t;
  };

  async function world(tabId: number): Promise<number> {
    const tree = (await send(tabId, "Page.getFrameTree")) as { frameTree: { frame: { id: string } } };
    const made = (await send(tabId, "Page.createIsolatedWorld", {
      frameId: tree.frameTree.frame.id,
      worldName: WORLD,
      grantUniveralAccess: false,
    })) as { executionContextId: number };
    return made.executionContextId;
  }

  /** Evaluates in the extension's world; a navigation drops that world, so a stale one is made again once. */
  async function evaluate<T>(tabId: number, expression: string, again = true): Promise<T> {
    const t = stateOf(tabId);
    if (t.context === null) t.context = await world(tabId);
    try {
      const r = (await send(tabId, "Runtime.evaluate", {
        expression,
        contextId: t.context,
        returnByValue: true,
        awaitPromise: true,
        userGesture: true,
      })) as {
        result?: { value?: unknown };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      };
      if (r.exceptionDetails) {
        throw new Error(
          r.exceptionDetails.exception?.description?.split("\n")[0] ?? r.exceptionDetails.text ?? "error",
        );
      }
      return r.result?.value as T;
    } catch (e) {
      if (again && /context|Execution context|Cannot find/i.test(messageOf(e))) {
        t.context = null;
        return evaluate<T>(tabId, expression, false);
      }
      throw e;
    }
  }

  async function mouse(tabId: number, type: string, x: number, y: number, extra: Record<string, unknown> = {}) {
    stateOf(tabId).mouse = { x, y };
    await send(tabId, "Input.dispatchMouseEvent", { type, x, y, ...extra });
  }

  async function clickPoint(tabId: number, x: number, y: number) {
    await mouse(tabId, "mouseMoved", x, y);
    await mouse(tabId, "mousePressed", x, y, { button: "left", buttons: 1, clickCount: 1 });
    await mouse(tabId, "mouseReleased", x, y, { button: "left", buttons: 0, clickCount: 1 });
  }

  async function pointOf(tabId: number, ref: string): Promise<{ x: number; y: number }> {
    const at = await evaluate<{ x: number; y: number } | { error: string }>(tabId, callOf(pagePointOf, ref));
    if ("error" in at) throw new Error(at.error);
    // Scrolling it into view may move the page under the pointer: give the layout one frame.
    await sleep(30);
    return at;
  }

  async function press(tabId: number, combo: string) {
    const parts = combo.split("+");
    const main = parts.pop() ?? "";
    const modifiers = modifiersOf(parts);
    const key = keyOf(main);
    const text = modifiers & ~8 ? "" : key.text;
    await send(tabId, "Input.dispatchKeyEvent", {
      type: text ? "keyDown" : "rawKeyDown",
      key: key.key,
      code: key.code,
      windowsVirtualKeyCode: key.keyCode,
      modifiers,
      text,
      unmodifiedText: text,
    });
    await send(tabId, "Input.dispatchKeyEvent", {
      type: "keyUp",
      key: key.key,
      code: key.code,
      windowsVirtualKeyCode: key.keyCode,
      modifiers,
    });
  }

  async function fill(tabId: number, ref: string, text: string) {
    const at = await pointOf(tabId, ref);
    await clickPoint(tabId, at.x, at.y);
    const focused = await evaluate<{ ok: true; empty: boolean } | { error: string }>(
      tabId,
      callOf(pageFocusField, ref),
    );
    if ("error" in focused) throw new Error(focused.error);
    if (!focused.empty) await press(tabId, "Backspace");
    if (text) await send(tabId, "Input.insertText", { text });
  }

  async function run(tabId: number, command: ChromeCommand): Promise<ChromeAnswer> {
    const [a = "", b = "", c = ""] = command.args;
    switch (command.command) {
      case "snapshot":
        return ok(await evaluate(tabId, callOf(pageSnapshot, SNAPSHOT_LINES)));
      case "open": {
        if (!/^https?:\/\//i.test(a)) return fail("open takes a full address (https://…)");
        const r = (await send(tabId, "Page.navigate", { url: a })) as { errorText?: string };
        stateOf(tabId).context = null;
        return r.errorText ? fail(`${a} didn't open: ${r.errorText}`) : ok({ url: a });
      }
      case "back": {
        const h = (await send(tabId, "Page.getNavigationHistory")) as {
          currentIndex: number;
          entries: { id: number }[];
        };
        const entry = h.entries[h.currentIndex - 1];
        if (!entry) return fail("there is no page to go back to");
        await send(tabId, "Page.navigateToHistoryEntry", { entryId: entry.id });
        stateOf(tabId).context = null;
        return ok();
      }
      case "click": {
        const at = await pointOf(tabId, a);
        await clickPoint(tabId, at.x, at.y);
        return ok();
      }
      case "hover": {
        const at = await pointOf(tabId, a);
        await mouse(tabId, "mouseMoved", at.x, at.y);
        return ok();
      }
      case "check":
      case "uncheck": {
        const state = await evaluate<{ checked: boolean } | { error: string }>(tabId, callOf(pageChecked, a));
        if ("error" in state) return fail(state.error);
        if (state.checked !== (command.command === "check")) {
          const at = await pointOf(tabId, a);
          await clickPoint(tabId, at.x, at.y);
        }
        return ok();
      }
      case "fill":
        await fill(tabId, a, b);
        return ok();
      case "select": {
        const r = await evaluate<{ ok: true } | { error: string }>(tabId, callOf(pageSelect, a, b));
        return "error" in r ? fail(r.error) : ok();
      }
      case "press":
        await press(tabId, a);
        return ok();
      case "scroll": {
        const px = Number(b) || 600;
        const v = await evaluate<{ width: number; height: number }>(tabId, callOf(pageViewport));
        const dx = a === "left" ? -px : a === "right" ? px : 0;
        const dy = a === "up" ? -px : a === "down" ? px : 0;
        await mouse(tabId, "mouseWheel", v.width / 2, v.height / 2, { deltaX: dx, deltaY: dy });
        return ok();
      }
      case "mouse": {
        const t = stateOf(tabId);
        if (a === "move") {
          await mouse(tabId, "mouseMoved", Number(b), Number(c));
          return ok();
        }
        if (a === "down" || a === "up") {
          await mouse(tabId, a === "down" ? "mousePressed" : "mouseReleased", t.mouse.x, t.mouse.y, {
            button: "left",
            buttons: a === "down" ? 1 : 0,
            clickCount: 1,
          });
          return ok();
        }
        return fail(`mouse ${a} isn't known`);
      }
      case "keyboard":
        if (a !== "inserttext" && a !== "type") return fail(`keyboard ${a} isn't known`);
        await send(tabId, "Input.insertText", { text: b });
        return ok();
      case "wait": {
        if (a === "--load") {
          const limit = Number(command.args[command.args.indexOf("--timeout") + 1]) || 8000;
          const start = Date.now();
          while (Date.now() - start < limit) {
            if (await evaluate<boolean>(tabId, callOf(pageLoaded)).catch(() => false)) return ok();
            await sleep(100);
          }
          return fail("the page was still loading");
        }
        await sleep(Math.min(Number(a) || 0, 60_000));
        return ok();
      }
      case "eval": {
        const source = a === "-b" ? new TextDecoder().decode(Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0))) : a;
        return ok({ result: await evaluate(tabId, source) });
      }
      case "get":
        if (a === "url") return ok({ url: (await chrome.tabs.get(tabId)).url ?? "" });
        if (a === "title") return ok({ title: (await chrome.tabs.get(tabId)).title ?? "" });
        return fail(`get ${a} isn't known`);
      default:
        // A Vault secret is never typed here: the person's own browser has their own passwords (ADR 0277 §7).
        return fail(`${command.command} isn't done in your own browser`);
    }
  }

  return {
    async attach(tabId) {
      if (tabs.has(tabId)) return;
      try {
        await chrome.debugger.attach({ tabId }, "1.3");
      } catch (e) {
        // The worker was restarted while the browser kept the tab attached to this extension.
        if (!/already attached/i.test(messageOf(e))) throw e;
      }
      stateOf(tabId);
    },
    async detach(tabId) {
      tabs.delete(tabId);
      await chrome.debugger.detach({ tabId }).catch(() => {});
    },
    async run(tabId, command) {
      try {
        return await run(tabId, command);
      } catch (e) {
        return fail(messageOf(e));
      }
    },
    async capture(tabId): Promise<ChromeImage | null> {
      const v = await evaluate<{ width: number; height: number; ratio: number }>(tabId, callOf(pageViewport));
      const shot = (await send(tabId, "Page.captureScreenshot", { format: "jpeg", quality: 70 })) as { data: string };
      return {
        data: shot.data,
        width: Math.round(v.width * v.ratio),
        height: Math.round(v.height * v.ratio),
        viewport: { width: v.width, height: v.height },
      };
    },
  };
}

/** Forgets a tab the browser stopped driving (closed, or the person pressed Cancel on the browser's bar). */
export function isDriverGone(reason: string): boolean {
  return reason === "target_closed" || reason === "canceled_by_user";
}
