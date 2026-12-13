import { type Control, LESSON_PORT, type LessonUpdate, MAX_STEPS, skillDraft } from "./lesson";
import { el, t } from "./panel-dom";

function download(text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const link = el("a", { href: url, download: "SKILL.md" });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** All fields, including the user's own words, live only in this panel. */
export function lessonPanel() {
  const card = el("section", { className: "card lesson" });
  const heading = () => el("p", { className: "label" }, t("teach"));
  let linked: string | undefined;
  let available: number | undefined;
  let tab: number | undefined;
  let port: chrome.runtime.Port | null = null;
  let review = false;
  const dismiss = () => el("button", { className: "link", onclick: reset }, t("teachDiscard"));

  function requestStop() {
    try {
      port?.postMessage("stop");
    } catch {
      // A tab may disappear while the port's disconnect callback is still queued.
    }
  }

  function reset() {
    const old = port;
    port = null;
    old?.disconnect();
    tab = undefined;
    review = false;
    card.replaceChildren(el("button", { onclick: consent }, t("teach")));
    card.hidden = available === undefined;
  }

  function consent() {
    if (available === undefined) return;
    tab = available;
    const title = el("input", {
      placeholder: t("teachExample"),
      ariaLabel: t("teachTask"),
      maxLength: 160,
      autocomplete: "off",
    });
    const start = el(
      "button",
      {
        className: "primary",
        disabled: true,
        onclick: () => {
          if (tab !== undefined && tab === available && title.value.trim()) record(tab, title.value);
        },
      },
      t("teachBegin"),
    );
    title.oninput = () => {
      start.disabled = !title.value.trim();
    };
    card.replaceChildren(
      heading(),
      el("p", {}, t("teachConsent")),
      el("label", {}, t("teachTask"), title),
      start,
      el("button", { className: "link", onclick: reset }, t("cancel")),
    );
    title.focus();
  }

  function record(tabId: number, task: string) {
    const connection = chrome.runtime.connect({ name: LESSON_PORT + tabId });
    port = connection;
    const status = el("div", { className: "working", role: "status" }, t("teachStarting"));
    const latest = el("p", {});
    let started = false;
    let steps: Control[] = [];
    const stop = el(
      "button",
      {
        onclick: () => {
          stop.disabled = true;
          requestStop();
        },
      },
      t("teachStop"),
    );
    card.replaceChildren(heading(), status, latest, stop, dismiss());
    function finish() {
      if (port !== connection) return;
      port = null;
      if (started) edit(task, steps);
      else {
        review = true;
        card.replaceChildren(heading(), el("p", { className: "problem", role: "alert" }, t("teachFailed")), dismiss());
      }
    }
    connection.onDisconnect.addListener(finish);
    connection.onMessage.addListener((msg) => {
      if (port !== connection) return;
      const update = msg as LessonUpdate;
      steps = update.steps;
      if (update.status !== "recording") {
        finish();
        return;
      }
      started = true;
      status.textContent = `${t("teachActive")} · ${steps.length}/${MAX_STEPS}`;
      latest.textContent = steps.length
        ? steps
            .slice(-3)
            .map((c) => t(`teach_${c}`))
            .join(" → ")
        : t("teachWaiting");
    });
  }

  function edit(task: string, steps: Control[]) {
    review = true;
    const title = el("input", { value: task, ariaLabel: t("teachTask"), maxLength: 160, autocomplete: "off" });
    const body = el("textarea", {
      rows: 7,
      maxLength: 8000,
      ariaLabel: t("teachSteps"),
      placeholder: t("teachEmpty"),
      spellcheck: false,
      value: steps.map((kind, i) => `${i + 1}. ${t(`teach_${kind}`)} […]`).join("\n"),
    });
    const feedback = el("p", { role: "status" });
    const draft = () => skillDraft(title.value, body.value, t("teachSafety"));
    const save = el(
      "button",
      {
        className: "primary",
        onclick: () => {
          const text = draft();
          if (text) download(text);
        },
      },
      "SKILL.md ↓",
    );
    const copy = el(
      "button",
      {
        className: "small",
        onclick: async () => {
          const text = draft();
          if (!text) return;
          try {
            await navigator.clipboard.writeText(text);
            feedback.textContent = t("teachCopied");
          } catch {
            feedback.textContent = t("teachCopyFailed");
          }
        },
      },
      t("teachCopy"),
    );
    const sync = () => {
      feedback.textContent = "";
      save.disabled = copy.disabled = !draft();
    };
    title.oninput = sync;
    body.oninput = sync;
    sync();
    card.replaceChildren(
      heading(),
      el("strong", {}, t("teachReview")),
      el("p", {}, t("teachReviewHelp")),
      el("label", {}, t("teachTask"), title),
      el("label", {}, t("teachSteps"), body),
      el("div", { className: "row" }, save, copy),
      feedback,
      dismiss(),
    );
  }

  function update(linkId: string | undefined, tabId: number | undefined) {
    available = tabId;
    if (linked !== linkId || !linkId) reset();
    linked = linkId;
    if (tab !== undefined && tab !== available && !review) {
      if (port) requestStop();
      else reset();
    }
    card.hidden = tab === undefined && available === undefined;
    return card;
  }
  window.addEventListener("pagehide", reset);
  reset();
  return { update, reset };
}
