import { createCdpDriver, isDriverGone } from "./driver/cdp";
import { messageOf, runBatch } from "./driver/types";
import {
  CHROME_CLOSE,
  CHROME_PROTOCOL,
  type ChromeAnswer,
  type ChromeTab,
  type FromExtension,
  type ToExtension,
} from "./protocol";
import {
  codeOf,
  type Linked,
  type PanelAsk,
  type PanelState,
  patchLive,
  readLinked,
  readLive,
  serverOf,
  writeLinked,
} from "./state";
import { openLesson, stopAllTeaching, stopTeaching, teaching } from "./teach-worker";

/**
 * The extension's worker (ADR 0277): links this browser to a person in an Orbit workspace, keeps one socket to the
 * server, and runs an agent's commands only in the tabs the person shared from the panel.
 */

const driver = createCdpDriver();
const PING_MS = 20_000;
const GROUP_TITLE = "Orbit";
const t = (name: string, sub?: string | string[]) => chrome.i18n.getMessage(name, sub) || name;

let socket: WebSocket | null = null;
let ping: ReturnType<typeof setInterval> | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;
let retries = 0;
/** Pages sent to My notes in the Handbook, waiting for the server's answer. */
const keeps = new Map<string, (answer: { ok: boolean; error?: string }) => void>();
const KEEP_MS = 15_000;
/** One batch at a time per tab: a plan's commands never interleave with another's. */
const queues = new Map<number, Promise<unknown>>();
chrome.runtime.onConnect.addListener((port) => openLesson(port, queues));

function send(frame: FromExtension) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(frame));
}

async function sharedTabs(): Promise<ChromeTab[]> {
  const live = await readLive();
  return Object.entries(live.shared).map(([id, tab]) => ({ id, title: tab.title, url: tab.url }));
}

async function browserName(): Promise<string> {
  const data = (navigator as unknown as { userAgentData?: { brands?: { brand: string }[] } }).userAgentData;
  const brand =
    data?.brands?.map((b) => b.brand).find((b) => !/not|chromium/i.test(b)) ??
    ("brave" in navigator ? "Brave" : "Chromium");
  const os = (await chrome.runtime.getPlatformInfo()).os;
  const names: Record<string, string> = { win: "Windows", mac: "macOS", linux: "Linux", cros: "ChromeOS" };
  const place = names[os] ?? os;
  return `${brand.replace(/^Google /, "")} on ${place}`;
}

function socketUrl(server: string) {
  return `${server.replace(/^http/, "ws")}/api/chrome/v1/socket`;
}

function stopSocket() {
  stopAllTeaching();
  if (ping) clearInterval(ping);
  if (retry) clearTimeout(retry);
  ping = null;
  retry = null;
  const s = socket;
  socket = null;
  if (s && s.readyState <= WebSocket.OPEN) s.close(1000);
}

async function connect() {
  const linked = await readLinked();
  if (!linked.token) return;
  if (socket && socket.readyState <= WebSocket.OPEN) return;
  await patchLive({ status: "connecting" });
  const s = new WebSocket(socketUrl(linked.server));
  socket = s;
  s.onopen = async () => {
    send({
      t: "hello",
      token: linked.token ?? "",
      version: CHROME_PROTOCOL,
      browser: await browserName(),
      tabs: await sharedTabs(),
    });
  };
  s.onmessage = (event) => {
    let frame: ToExtension;
    try {
      frame = JSON.parse(String(event.data)) as ToExtension;
    } catch {
      return;
    }
    void onFrame(frame);
  };
  s.onclose = (event) => {
    if (socket !== s) return;
    socket = null;
    if (ping) clearInterval(ping);
    ping = null;
    void closed(event.code);
  };
}

async function closed(code: number) {
  stopAllTeaching();
  if (code === CHROME_CLOSE.unlinked || code === CHROME_CLOSE.closed) {
    // The link was removed in Orbit, or the workspace closed: this browser connects again only from the panel.
    const linked = await readLinked();
    await writeLinked({ server: linked.server });
    await patchLive({ status: "off", problem: t(code === CHROME_CLOSE.closed ? "problemClosed" : "problemUnlinked") });
    await unshareAll();
    return;
  }
  if (code === CHROME_CLOSE.replaced) {
    await patchLive({ status: "off" });
    return;
  }
  await patchLive({ status: "connecting" });
  retries += 1;
  const wait = Math.min(60_000, 1000 * 2 ** Math.min(retries, 6));
  retry = setTimeout(() => void connect(), wait);
}

async function onFrame(frame: ToExtension) {
  switch (frame.t) {
    case "welcome":
      retries = 0;
      await patchLive({ status: "on", problem: null });
      if (ping) clearInterval(ping);
      ping = setInterval(() => send({ t: "ping" }), PING_MS);
      return;
    case "batch":
      await inTab(frame.id, frame.tabId, frame.agent, async (tabId) => ({
        answers: await runBatch(driver, tabId, frame.commands),
      }));
      return;
    case "capture":
      await inTab(frame.id, frame.tabId, "", async (tabId) => ({ image: await driver.capture(tabId) }));
      return;
    case "kept":
      keeps.get(frame.id)?.({ ok: frame.ok, error: frame.error });
      keeps.delete(frame.id);
      return;
    case "bye":
      await patchLive({ problem: frame.reason });
      return;
    case "pong":
      return;
  }
}

/** Runs work in a shared tab, one at a time per tab, and answers the server. */
async function inTab(
  id: string,
  tabText: string,
  agent: string,
  work: (tabId: number) => Promise<{ answers?: ChromeAnswer[]; image?: unknown }>,
) {
  const tabId = Number(tabText);
  const live = await readLive();
  if (!live.shared[tabText]) {
    send({ t: "answer", id, error: "That tab isn't shared any more" });
    return;
  }
  if (teaching(tabId)) {
    send({ t: "answer", id, error: "The person is demonstrating a task in that tab. Wait for them to finish." });
    return;
  }
  const before = queues.get(tabId) ?? Promise.resolve();
  const turn = before.then(async () => {
    if (agent) {
      await patchLive({ activity: { tabId, agent, at: Date.now() } });
      await chrome.action.setBadgeText({ tabId, text: "•" }).catch(() => {});
    }
    try {
      await driver.attach(tabId);
      const out = await work(tabId);
      send({ t: "answer", id, ...(out as { answers?: ChromeAnswer[] }) });
    } catch (e) {
      send({ t: "answer", id, error: messageOf(e) });
    } finally {
      if (agent) await chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
    }
  });
  queues.set(
    tabId,
    turn.catch(() => {}),
  );
  await turn;
}

async function tellTabs() {
  send({ t: "tabs", tabs: await sharedTabs() });
}

async function share(tabId: number) {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.url || !/^https?:\/\//i.test(tab.url)) throw new Error(t("problemNotWeb"));
  await driver.attach(tabId);
  const live = await readLive();
  await patchLive({ shared: { ...live.shared, [String(tabId)]: { title: tab.title ?? "", url: tab.url } } });
  await groupTab(tab);
  await tellTabs();
}

async function groupTab(tab: chrome.tabs.Tab) {
  if (tab.id === undefined) return;
  try {
    const [group] = await chrome.tabGroups.query({ title: GROUP_TITLE, windowId: tab.windowId });
    const id = await chrome.tabs.group({ tabIds: tab.id, ...(group ? { groupId: group.id } : {}) });
    if (!group) await chrome.tabGroups.update(id, { title: GROUP_TITLE, color: "blue" });
  } catch {
    // A browser without tab groups still shares the tab.
  }
}

async function unshare(tabId: number, tell = true) {
  stopTeaching(tabId);
  const live = await readLive();
  const shared = { ...live.shared };
  delete shared[String(tabId)];
  await patchLive({ shared, activity: live.activity?.tabId === tabId ? null : live.activity });
  await driver.detach(tabId);
  await chrome.tabs.ungroup(tabId).catch(() => {});
  if (tell) await tellTabs();
}

async function unshareAll() {
  const live = await readLive();
  for (const id of Object.keys(live.shared)) await unshare(Number(id), false);
}

async function redeem(server: string, code: string) {
  try {
    const res = await fetch(`${server}/api/chrome/v1/redeem`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, name: await browserName() }),
    });
    if (!res.ok) throw new Error(t("problemCode"));
    const body = (await res.json()) as {
      token: string;
      linkId: string;
      org: { id: string; name: string };
      person: { name: string };
    };
    const linked: Linked = { server, token: body.token, linkId: body.linkId, org: body.org, person: body.person.name };
    await writeLinked(linked);
    await patchLive({ problem: null });
    stopSocket();
    retries = 0;
    await connect();
  } catch (e) {
    await patchLive({ problem: e instanceof TypeError ? t("problemServer") : messageOf(e) });
  }
}

// Pairing: the server's page carries a one-time code in its address once the person chose a workspace.
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.url || change.status === "loading") stopTeaching(tabId);
  void (async () => {
    const live = await readLive();
    const key = String(tabId);
    if (live.shared[key] && (change.url || change.title)) {
      await patchLive({
        shared: { ...live.shared, [key]: { title: tab.title ?? "", url: tab.url ?? live.shared[key].url } },
      });
      await tellTabs();
    }
    if (!change.url) return;
    const linked = await readLinked();
    const code = codeOf(change.url, linked.server);
    if (code) await redeem(linked.server, code);
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  stopTeaching(tabId);
  void readLive().then((live) => (live.shared[String(tabId)] ? unshare(tabId) : undefined));
});

chrome.debugger.onDetach.addListener((source, reason) => {
  if (source.tabId === undefined || !isDriverGone(reason)) return;
  void unshare(source.tabId);
});

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  void handle(message as PanelAsk)
    .then(reply)
    .catch((e: unknown) => reply({ error: messageOf(e) }));
  return true;
});

/** Sends a page to My notes in the Handbook and waits for the server to keep it. */
async function keepPage(page: {
  url: string;
  title: string;
  note?: string;
}): Promise<{ kept: true } | { error: string }> {
  if (socket?.readyState !== WebSocket.OPEN) return { error: t("keepOffline") };
  const id = crypto.randomUUID();
  const answer = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
    const timer = setTimeout(() => {
      keeps.delete(id);
      resolve({ ok: false, error: "timeout" });
    }, KEEP_MS);
    keeps.set(id, (a) => {
      clearTimeout(timer);
      resolve(a);
    });
    send({ t: "keep", id, url: page.url, title: page.title, note: page.note });
  });
  return answer.ok ? { kept: true } : { error: t("keepFailed") };
}

async function handle(ask: PanelAsk): Promise<PanelState | { error: string } | { kept: true }> {
  switch (ask.t) {
    case "keep":
      return keepPage(ask);
    case "connect": {
      const linked = await readLinked();
      await chrome.tabs.create({ url: `${linked.server}/chrome/connect`, active: true });
      break;
    }
    case "server": {
      const server = serverOf(ask.url);
      if (!server) return { error: t("problemAddress") };
      const linked = await readLinked();
      if (server !== linked.server) {
        stopSocket();
        await unshareAll();
        await writeLinked({ server });
        await patchLive({ status: "off", problem: null });
      }
      break;
    }
    case "share":
      await share(ask.tabId);
      break;
    case "stop":
      await unshare(ask.tabId);
      break;
    case "unlink": {
      stopSocket();
      await unshareAll();
      const linked = await readLinked();
      await writeLinked({ server: linked.server });
      await patchLive({ status: "off", problem: null });
      break;
    }
    case "state":
      if (!socket && (await readLinked()).token) void connect();
      break;
  }
  // The panel needs to know whether a link exists, never the token itself.
  const { token, ...linked } = await readLinked();
  return { linked: { ...linked, ...(token ? { token: "linked" } : {}) }, live: await readLive() };
}

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});
chrome.runtime.onStartup.addListener(() => void connect());
// A worker the browser stopped wakes here at least every 30 s and connects again when its socket is gone.
void chrome.alarms.create("orbit-keep", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "orbit-keep" && !socket) void connect();
});
void connect();
