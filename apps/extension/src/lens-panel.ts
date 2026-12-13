import { callOf } from "./driver/page";
import { el, t } from "./panel-dom";
import { type Linked, readLinked, readLive } from "./state";

/** Isolated main frame. Only the visible selected text, never the DOM, a form
 * value, the URL or a screenshot. No attach, background listener or retry. */
export function selectedText() {
  if (document.hidden || document.activeElement?.closest("input,textarea,[contenteditable]")) return null;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0);
  const editable = (node: Node) =>
    (node instanceof Element ? node : node.parentElement)?.closest("input,textarea,[contenteditable]");
  if (editable(range.startContainer) || editable(range.endContainer)) return null;
  const root = range.commonAncestorContainer;
  if (root instanceof Element) {
    for (const field of Array.from(root.querySelectorAll("input,textarea,[contenteditable]"))) {
      if (range.intersectsNode(field)) return null;
    }
  }
  const text = selection.toString();
  return text.length <= 8000 && text.trim() ? text : null;
}

export async function captureSelected(tabId: number, link: string) {
  const current = async () => {
    const [[tab], linked, live] = await Promise.all([
      chrome.tabs.query({ active: true, currentWindow: true }),
      readLinked(),
      readLive(),
    ]);
    if (
      tab?.id !== tabId ||
      !tab.url?.match(/^https?:\/\//i) ||
      linked.linkId !== link ||
      live.status !== "on" ||
      !live.shared[String(tabId)]
    )
      throw new Error();
    return tab.url;
  };
  const url = await current();
  const send = (method: string, params?: Record<string, unknown>) =>
    chrome.debugger.sendCommand({ tabId }, method, params);
  const tree = (await send("Page.getFrameTree")) as { frameTree: { frame: { id: string } } };
  const { executionContextId } = (await send("Page.createIsolatedWorld", {
    frameId: tree.frameTree.frame.id,
    worldName: "orbit.lens",
  })) as { executionContextId: number };
  const answer = (await send("Runtime.evaluate", {
    expression: callOf(selectedText),
    contextId: executionContextId,
    returnByValue: true,
  })) as { result?: { value?: unknown } };
  const text = answer.result?.value;
  if (typeof text !== "string" || !text.trim() || text.length > 8000 || (await current()) !== url) throw new Error();
  return text;
}

export function matchesLensRecipient(message: unknown, senderUrl: string | undefined, linked: Linked) {
  if (!message || typeof message !== "object" || !senderUrl || !linked.linkId || !linked.org) return false;
  const req = message as Record<string, unknown>;
  try {
    const url = new URL(senderUrl);
    return (
      req.t === "orbit.lens.take" &&
      url.origin === linked.server &&
      url.pathname === "/org/" + linked.org.id + "/pilot" &&
      req.orgId === linked.org.id &&
      Array.isArray(req.links) &&
      req.links.includes(linked.linkId)
    );
  } catch {
    return false;
  }
}

export function lensPanel() {
  const card = el("section", { className: "card lesson" });
  let current: Linked | undefined;
  let available: number | undefined;
  let releaseUntil = 0;
  let version = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let editing: HTMLTextAreaElement | undefined;
  function reset() {
    version++;
    editing = undefined;
    releaseUntil = 0;
    clearTimeout(timer);
    card.hidden = available === undefined;
    card.replaceChildren(el("button", { onclick: () => void capture() }, t("lensCapture")));
  }
  async function capture() {
    const tab = available;
    if (tab === undefined || !current?.linkId) return;
    const id = ++version;
    card.replaceChildren(el("p", { role: "status" }, t("lensReading")));
    try {
      const text = await captureSelected(tab, current.linkId);
      if (id !== version) return;
      if (tab !== available) return reset();
      const input = el("textarea", {
        value: text,
        maxLength: 8000,
        rows: 5,
        autocomplete: "off",
        spellcheck: false,
        ariaLabel: t("lensReview"),
      });
      editing = input;
      const note = el("p", { role: "status" }, t("lensHint"));
      const release = el(
        "button",
        {
          className: "primary",
          onclick: () => {
            if (!input.value.trim() || id !== version) return;
            input.readOnly = true;
            release.disabled = true;
            releaseUntil = Date.now() + 60000;
            clearTimeout(timer);
            timer = setTimeout(reset, 60000);
            note.textContent = t("lensReady");
          },
        },
        t("lensRelease"),
      );
      timer = setTimeout(reset, 300000);
      card.replaceChildren(
        el("strong", {}, t("lensReview")),
        el("p", {}, [current.person, current.org?.name, current.server].join(" · ")),
        input,
        note,
        release,
        el("button", { onclick: reset }, t("cancel")),
      );
      input.focus();
    } catch {
      if (id === version) {
        reset();
        card.append(el("p", { role: "alert" }, t("lensFailed")));
      }
    }
  }
  // Message only from the paired server, restricted again by the exact workspace
  // path and the signed-in user's active link list. Hand off once, while this
  // panel stays open. No selection goes into the URL, storage or service worker.
  chrome.runtime.onMessageExternal.addListener((message, sender, reply) => {
    const linked = current;
    if (
      !linked ||
      !editing ||
      !releaseUntil ||
      Date.now() >= releaseUntil ||
      !matchesLensRecipient(message, sender.url, linked)
    )
      return;
    const id = version;
    void Promise.all([readLinked(), readLive()])
      .then(([latest, live]) => {
        if (
          id !== version ||
          !editing ||
          Date.now() >= releaseUntil ||
          latest.linkId !== linked.linkId ||
          live.status !== "on" ||
          !matchesLensRecipient(message, sender.url, latest)
        )
          return reply(null);
        const text = editing.value;
        reset();
        reply({ text });
      })
      .catch(() => reply(null));
    return true;
  });
  window.addEventListener("pagehide", reset);
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") reset();
  });
  return {
    reset,
    update(linked: Linked, tabId: number | undefined, online: boolean) {
      available = tabId;
      if (
        current?.linkId !== linked.linkId ||
        current?.server !== linked.server ||
        current?.org?.id !== linked.org?.id ||
        !online
      )
        reset();
      current = linked;
      card.hidden = !editing && available === undefined;
      return card;
    },
  };
}
