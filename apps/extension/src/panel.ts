import type { PanelAsk, PanelState } from "./state";

/** The side panel (ADR 0277 §3): connect this browser, share the current tab, see what agents do and stop them. */

const app = document.getElementById("app") as HTMLElement;
const t = (name: string, sub?: string | string[]) => chrome.i18n.getMessage(name, sub) || name;

let state: PanelState | null = null;
let current: chrome.tabs.Tab | null = null;
let editing = false;
let note: string | null = null;
/** The page just kept in My notes in the Handbook, and whether one is on its way. */
let keptUrl: string | null = null;
let keeping = false;

/** "Save to My notes": the current page in the person's My notes (ADR 0310 §2). */
async function keep(url: string, title: string) {
  keeping = true;
  render();
  const r = (await chrome.runtime.sendMessage({ t: "keep", url, title })) as { kept: true } | { error: string };
  keeping = false;
  if ("error" in r) note = r.error;
  else {
    keptUrl = url;
    note = null;
  }
  render();
}

async function ask(a: PanelAsk) {
  const r = (await chrome.runtime.sendMessage(a)) as PanelState | { error: string };
  if ("error" in r) {
    note = r.error;
  } else {
    state = r;
    note = null;
  }
  render();
}

async function refreshTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  current = tab ?? null;
  render();
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
  ...kids: (Node | string | null)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k !== null) node.append(k);
  return node;
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

function serverLine() {
  if (!state) return null;
  if (editing) {
    const input = el("input", { value: state.linked.server, type: "url", ariaLabel: t("server") });
    const form = el(
      "form",
      { className: "card" },
      el("p", { className: "label" }, t("server")),
      input,
      el(
        "div",
        { className: "row" },
        el("button", { type: "submit", className: "small" }, t("save")),
        el(
          "button",
          {
            type: "button",
            className: "small link",
            onclick: () => {
              editing = false;
              render();
            },
          },
          t("cancel"),
        ),
      ),
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      editing = false;
      void ask({ t: "server", url: input.value });
    };
    setTimeout(() => input.focus(), 0);
    return form;
  }
  return el(
    "div",
    { className: "row quiet" },
    el("span", { className: "grow" }, `${t("server")}: ${hostOf(state.linked.server)}`),
    el(
      "button",
      {
        className: "link",
        onclick: () => {
          editing = true;
          render();
        },
      },
      t("change"),
    ),
  );
}

function render() {
  if (!state) return;
  const { linked, live } = state;
  const problem = note ?? live.problem;
  const parts: (Node | null)[] = [];

  if (!linked.token) {
    parts.push(
      el(
        "div",
        { className: "hero" },
        el("img", { className: "mark", src: "icons/mark.png", alt: "" }),
        el("h1", {}, t("title")),
        el("p", {}, t("lead")),
      ),
      el("button", { className: "primary", onclick: () => void ask({ t: "connect" }) }, t("connect")),
      problem ? el("p", { className: "problem", role: "alert" }, problem) : null,
      el("div", { className: "foot" }, serverLine()),
    );
    app.replaceChildren(...parts.filter((p): p is Node => p !== null));
    return;
  }

  const on = live.status === "on";
  parts.push(
    el(
      "div",
      { className: "status" },
      el("span", { className: `dot${on ? " on" : ""}` }),
      el(
        "span",
        { className: "grow" },
        on
          ? t("connectedTo", linked.org?.name ?? "Orbit")
          : live.status === "connecting"
            ? t("connecting")
            : t("offline"),
      ),
    ),
  );
  if (problem) parts.push(el("p", { className: "problem", role: "alert" }, problem));

  // This tab: share it or stop.
  const tabId = current?.id;
  const sharedHere = tabId !== undefined && !!live.shared[String(tabId)];
  const web = !!current?.url && /^https?:\/\//i.test(current.url);
  const card = el(
    "section",
    { className: "card" },
    el("p", { className: "label" }, t("thisTab")),
    el(
      "div",
      { className: "grow" },
      el("div", { className: "title" }, current?.title || hostOf(current?.url ?? "")),
      el("div", { className: "host" }, hostOf(current?.url ?? "")),
    ),
  );
  if (live.activity && live.activity.tabId === tabId && Date.now() - live.activity.at < 60_000) {
    card.append(el("div", { className: "working" }, t("working", live.activity.agent)));
  }
  if (!web) {
    card.append(el("p", {}, t("cantShare")));
  } else if (sharedHere && tabId !== undefined) {
    card.append(
      el("p", {}, t("shared")),
      el("button", { onclick: () => void ask({ t: "stop", tabId }) }, t("stopSharing")),
    );
  } else if (tabId !== undefined) {
    card.append(el("button", { className: "primary", onclick: () => void ask({ t: "share", tabId }) }, t("share")));
  }
  if (web && on && current?.url) {
    const url = current.url;
    const title = current.title ?? "";
    card.append(
      keptUrl === url
        ? el("p", { className: "kept", role: "status" }, t("kept"))
        : el("button", { disabled: keeping, onclick: () => void keep(url, title) }, keeping ? t("keeping") : t("keep")),
    );
  }
  parts.push(card);

  // Every shared tab.
  const shared = Object.entries(live.shared);
  const list = el("div", { className: "list" });
  if (shared.length === 0) list.append(el("p", {}, t("none")));
  for (const [id, tab] of shared) {
    const busy = live.activity?.tabId === Number(id) && Date.now() - live.activity.at < 60_000;
    list.append(
      el(
        "div",
        { className: "item" },
        el(
          "div",
          { className: "grow" },
          el("div", { className: "title" }, tab.title || hostOf(tab.url)),
          el("div", { className: "host" }, busy && live.activity ? t("working", live.activity.agent) : hostOf(tab.url)),
        ),
        el("button", { className: "small", onclick: () => void ask({ t: "stop", tabId: Number(id) }) }, t("stop")),
      ),
    );
  }
  parts.push(el("section", { className: "card" }, el("p", { className: "label" }, t("sharedTabs")), list));

  const foot = el("div", { className: "foot" }, serverLine());
  if (!on && live.status !== "connecting") {
    foot.append(el("button", { className: "link", onclick: () => void ask({ t: "connect" }) }, t("reconnect")));
  }
  foot.append(el("button", { className: "link", onclick: () => void ask({ t: "unlink" }) }, t("unlink")));
  parts.push(foot);
  app.replaceChildren(...parts.filter((p): p is Node => p !== null));
}

document.documentElement.lang = chrome.i18n.getUILanguage();
chrome.storage.onChanged.addListener(() => void ask({ t: "state" }));
chrome.tabs.onActivated.addListener(() => void refreshTab());
chrome.tabs.onUpdated.addListener((id) => {
  if (id === current?.id) void refreshTab();
});
void refreshTab();
void ask({ t: "state" });
