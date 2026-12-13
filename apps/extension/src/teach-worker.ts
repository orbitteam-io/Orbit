import { lessonWorld } from "./driver/lesson";
import { type Control, LESSON_MS, LESSON_PORT, type LessonUpdate } from "./lesson";
import { readLive } from "./state";

/**
 * A session has one owning panel and one already shared tab. The tab is reserved before waiting
 * for any pending agent work. All capture state is ephemeral, never written to Chrome storage.
 */
const lessons = new Map<number, () => void>();
export const teaching = (tabId: number) => lessons.has(tabId);
export const stopTeaching = (tabId: number) => lessons.get(tabId)?.();
export function stopAllTeaching() {
  for (const stop of lessons.values()) stop();
}

export function openLesson(port: chrome.runtime.Port, queues: Map<number, Promise<unknown>>) {
  if (!port.name.startsWith(LESSON_PORT)) return;
  const tabId = Number(port.name.slice(LESSON_PORT.length));
  if (
    port.sender?.url !== chrome.runtime.getURL("panel.html") ||
    !Number.isSafeInteger(tabId) ||
    tabId <= 0 ||
    lessons.has(tabId)
  ) {
    port.disconnect();
    return;
  }

  let closing = false;
  let disconnected = false;
  let started = false;
  let steps: Control[] = [];
  let wake: (() => void) | undefined;
  const stop = () => {
    closing = true;
    wake?.();
  };
  lessons.set(tabId, stop);
  port.onMessage.addListener((message) => {
    if (message === "stop") stop();
  });
  port.onDisconnect.addListener(() => {
    disconnected = true;
    stop();
  });
  const post = (status: LessonUpdate["status"]) => {
    if (disconnected) return;
    try {
      port.postMessage({ status, steps } satisfies LessonUpdate);
    } catch {
      disconnected = true;
      stop();
    }
  };
  const wait = () =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 500);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  void (async () => {
    let observe: Awaited<ReturnType<typeof lessonWorld>> | undefined;
    const limit = setTimeout(stop, LESSON_MS);
    try {
      await queues.get(tabId);
      const tab = await chrome.tabs.get(tabId);
      const live = await readLive();
      if (
        closing ||
        !tab.active ||
        !tab.url?.match(/^https?:\/\//i) ||
        live.status !== "on" ||
        !live.shared[String(tabId)]
      )
        return;
      observe = await lessonWorld(tabId);
      if (closing) return;
      const initial = await observe("start");
      started = true;
      if (initial.done) return;
      post("recording");
      while (!closing) {
        await wait();
        if (closing) break;
        const next = await observe("read");
        const changed = next.steps.length !== steps.length;
        steps = next.steps;
        if (next.done) break;
        if (changed && !closing) post("recording");
      }
    } catch {
      // A navigation discards the old world. Keep only steps already reviewed by this panel.
    } finally {
      clearTimeout(limit);
      if (observe && started) {
        try {
          steps = (await observe("stop")).steps;
        } catch {
          /* lost page */
        }
      }
      lessons.delete(tabId);
      post(started ? "review" : "failed");
      if (!disconnected) port.disconnect();
    }
  })();
}
