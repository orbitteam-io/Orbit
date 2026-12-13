/**
 * The extension end to end in a real Chromium, against a stand-in server on this computer: pairing by the connected
 * page's code, the socket's hello, a shared tab, and a plan's commands (open, look, type, click) with their answers.
 * Run by hand (`bun scripts/e2e.ts` after `bun scripts/build.ts`): it needs a browser, so it is not a unit test.
 */
import { join } from "node:path";
import { chromium } from "playwright";

const dist = join(import.meta.dir, "..", "dist");
const CODE = "c".repeat(32);
type Frame = Record<string, unknown>;

const page = `<!doctype html><title>Compose</title><main><h1>New post</h1>
<div role="dialog" aria-label="Compose"><div contenteditable="true" aria-label="Post text"></div>
<button id="post" onclick="document.getElementById('out').textContent='Posted: '+document.querySelector('[contenteditable]').textContent">Post</button>
<p id="out"></p></div></main>`;

let sock: { send(s: string): void } | null = null;
const inbox: Frame[] = [];
const waiters: ((f: Frame) => void)[] = [];
const server = Bun.serve({
  port: 0,
  fetch(req, srv) {
    const url = new URL(req.url);
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (url.pathname === "/api/chrome/v1/redeem") {
      return Response.json(
        { token: "ocx_test", linkId: "link-1", org: { id: "org-1", name: "Acme" }, person: { name: "Ana" } },
        { headers: cors },
      );
    }
    if (url.pathname === "/api/chrome/v1/socket")
      return srv.upgrade(req) ? undefined : new Response("no", { status: 400 });
    if (url.pathname === "/compose") return new Response(page, { headers: { "content-type": "text/html" } });
    return new Response("<!doctype html><title>Connected</title><p>Connected", {
      headers: { "content-type": "text/html" },
    });
  },
  websocket: {
    open(ws) {
      sock = ws;
    },
    message(ws, data) {
      const f = JSON.parse(String(data)) as Frame;
      if (f.t === "hello") ws.send(JSON.stringify({ t: "welcome", linkId: "link-1" }));
      const w = waiters.shift();
      if (w) w(f);
      else inbox.push(f);
    },
  },
});
const base = `http://localhost:${server.port}`;
const next = (t: string, ms = 15_000) =>
  new Promise<Frame>((resolve, reject) => {
    const found = inbox.findIndex((f) => f.t === t);
    if (found >= 0) return resolve(inbox.splice(found, 1)[0] as Frame);
    const timer = setTimeout(() => reject(new Error(`no ${t} frame`)), ms);
    const take = (f: Frame) => {
      if (f.t !== t) {
        inbox.push(f);
        waiters.push(take);
        return;
      }
      clearTimeout(timer);
      resolve(f);
    };
    waiters.push(take);
  });
const check = (cond: unknown, what: string) => {
  if (!cond) throw new Error(`failed: ${what}`);
  console.log(`ok  ${what}`);
};

const ctx = await chromium.launchPersistentContext("", {
  // The full browser's new headless mode: the headless shell loads no extension.
  channel: "chromium",
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
});
try {
  const worker = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  const extId = new URL(worker.url()).host;
  const panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/panel.html`);
  await panel.evaluate((url) => chrome.runtime.sendMessage({ t: "server", url }), base);
  check(await panel.getByText("Connect to Orbit").isVisible(), "the panel asks to connect");

  const connected = await ctx.newPage();
  await connected.goto(`${base}/chrome/connected#code=${CODE}`);
  const hello = await next("hello");
  check(hello.token === "ocx_test" && hello.version === 1, "pairs by the code and says hello with its token");

  const tab = await ctx.newPage();
  await tab.goto(`${base}/compose`);
  const tabId = (await panel.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.url?.endsWith("/compose"))?.id;
  })) as number;
  await panel.getByText("Share this tab").waitFor();
  check(!(await panel.locator(".lesson").isVisible()), "teaching is hidden on an unshared tab");
  await panel.evaluate((id) => chrome.runtime.sendMessage({ t: "share", tabId: id }), tabId);
  const tabs = await next("tabs");
  check(
    (tabs.tabs as { id: string }[]).some((t) => t.id === String(tabId)),
    "a shared tab is reported",
  );

  const ask = (commands: Frame[]) => {
    sock?.send(JSON.stringify({ t: "batch", id: "b1", tabId: String(tabId), commands, agent: "Nova" }));
    return next("answer");
  };
  // Drive the panel without focusing its ordinary test tab, like a side panel next to the shared tab.
  const lesson = panel.locator(".lesson");
  const press = (name: string) =>
    lesson.getByRole("button", { name, exact: true }).evaluate((button: HTMLElement) => button.click());
  await press("Teach a task");
  check(await lesson.getByText("Start recording steps").isDisabled(), "requires a goal and an explicit start");
  await lesson.locator("input").fill("Prepare a post");
  await press("Start recording steps");
  await lesson.getByText(/Recording steps.*0\/40/).waitFor();
  const blocked = await ask([{ command: "snapshot", args: [], timeoutSeconds: 10 }]);
  check(typeof blocked.error === "string", "agents cannot act in the tab while teaching");
  sock?.send(JSON.stringify({ t: "capture", id: "during-lesson", tabId: String(tabId) }));
  check(typeof (await next("answer")).error === "string", "capture is paused while teaching");
  await tab.locator("[contenteditable]").fill("Private text");
  await tab.locator("#post").evaluate((button: HTMLElement) => button.click());
  await tab.locator("#post").click();
  await lesson.getByText(/Recording steps.*1\/40/).waitFor();
  await press("Stop and review");
  const steps = lesson.locator("textarea");
  await steps.waitFor();
  check((await steps.inputValue()) === "1. Click the button […]", "only the control type from a real click is kept");
  const download = lesson.getByRole("button", { name: /SKILL\.md/ });
  check(await download.isDisabled(), "unfinished drafts cannot be downloaded");
  await steps.fill("1. Review the content with the author.");
  const file = panel.waitForEvent("download");
  await download.evaluate((button: HTMLElement) => button.click());
  const draft = await (await file).path();
  const text = await Bun.file(draft).text();
  check(
    text.includes("name: lesson-prepare-a-post") &&
      text.includes("Review the content") &&
      !text.includes("Private text"),
    "the reviewed SKILL.md contains only user-supplied text and the safety reminder",
  );
  await press("Discard");
  check((await lesson.locator("textarea").count()) === 0, "discard clears the draft");
  await press("Teach a task");
  await lesson.locator("input").fill("Another task");
  await press("Start recording steps");
  await lesson.getByText(/Recording steps.*0\/40/).waitFor();
  await tab.reload();
  await steps.waitFor();
  await tab.locator("#post").click();
  check((await steps.inputValue()) === "", "recording ends on navigation and does not follow to the next page");
  await press("Discard");
  const look = (await ask([{ command: "snapshot", args: [], timeoutSeconds: 10 }])) as {
    answers: { ok: boolean; data: { snapshot: string; refs: Record<string, { role: string; name: string }> } }[];
  };
  const shot = look.answers[0]?.data;
  console.log(shot?.snapshot);
  const refOf = (role: string, name: string) =>
    Object.entries(shot?.refs ?? {}).find(([, v]) => v.role === role && v.name === name)?.[0];
  const box = refOf("textbox", "Post text");
  const post = refOf("button", "Post");
  check(box && post, "the look finds the post box and the Post button");

  const done = (await ask([
    { command: "fill", args: [`@${box}`, "Hello from Orbit"], timeoutSeconds: 10 },
    { command: "click", args: [`@${post}`], timeoutSeconds: 10 },
    { command: "snapshot", args: [], timeoutSeconds: 10 },
  ])) as { answers: { ok: boolean; text?: string; data?: { snapshot: string } }[] };
  console.log(JSON.stringify(done.answers.map((a) => (a.ok ? "ok" : a.text))));
  check(done.answers[2]?.data?.snapshot.includes("Posted: Hello from Orbit"), "types and clicks with trusted input");
  const trusted = await tab.evaluate(() => (document.querySelector("[contenteditable]") as HTMLElement).textContent);
  check(trusted === "Hello from Orbit", "the page holds the typed words");

  sock?.send(JSON.stringify({ t: "capture", id: "c1", tabId: String(tabId) }));
  const cap = (await next("answer")) as { image?: { data: string; viewport: { width: number } } };
  check(cap.image && cap.image.data.length > 1000 && cap.image.viewport.width > 0, "captures the tab");

  sock?.send(JSON.stringify({ t: "batch", id: "b2", tabId: "999999", commands: [], agent: "Nova" }));
  const refused = await next("answer");
  check(typeof refused.error === "string", "refuses a tab that wasn't shared");
  console.log("all good");
} finally {
  await ctx.close();
  server.stop(true);
}
