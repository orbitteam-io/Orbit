import { afterEach, beforeEach, expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import { browser, createTestServer, listen, seedOrg, signUp, type TestServer, upgradeStatus } from "./harness";

let t: TestServer;
beforeEach(async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
});
afterEach(async () => {
  await t.close();
});

const EXTENSION = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const json = async <T>(res: Response) => (await res.json()) as T;

/** An owner signed in, with a link made on the connect page and its one-time code. */
async function linkMade() {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const org = await seedOrg(owner);
  const made = await owner(`/api/app/organizations/${org.orgId}/chrome/links`, { json: {} });
  expect(made.status).toBe(200);
  const { code, link } = await json<{ code: string; link: { id: string } }>(made);
  return { owner, org, code, linkId: link.id };
}

const redeem = (code: string, origin: string | null = EXTENSION) =>
  t.app.request("/api/chrome/v1/redeem", {
    method: "POST",
    headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
    body: JSON.stringify({ code, name: "Chrome on Windows" }),
  });

test("the connect page's code is redeemed once, by an extension only", async () => {
  const { code } = await linkMade();
  expect((await redeem(code, "https://evil.example")).status).toBe(403);
  const first = await redeem(code);
  expect(first.status).toBe(200);
  expect(first.headers.get("access-control-allow-origin")).toBe(EXTENSION);
  const body = await json<{ token: string; org: { name: string } }>(first);
  expect(body.token.startsWith("ocx_")).toBe(true);
  expect((await redeem(code)).status).toBe(400);
});

test("linked browsers are listed for their person and removed", async () => {
  const { owner, org, code, linkId } = await linkMade();
  await redeem(code);
  const list = await json<{ links: { id: string; name: string; connected: boolean }[] }>(
    await owner(`/api/app/organizations/${org.orgId}/chrome/links`),
  );
  expect(list.links).toMatchObject([{ id: linkId, name: "Chrome on Windows", connected: true }]);
  expect((await owner(`/api/app/organizations/${org.orgId}/chrome/links/${linkId}`, { method: "DELETE" })).status).toBe(
    204,
  );
  expect(
    (await json<{ links: unknown[] }>(await owner(`/api/app/organizations/${org.orgId}/chrome/links`))).links,
  ).toEqual([]);
});

test("the socket takes extensions only, welcomes a token and is closed when its link is removed", async () => {
  const { owner, org, code, linkId } = await linkMade();
  const { token } = await json<{ token: string }>(await redeem(code));
  const server = listen(t);
  try {
    const url = `ws://127.0.0.1:${server.port}/api/chrome/v1/socket`;
    expect(await upgradeStatus(url, { origin: "https://evil.example" })).toBe(403);
    const ws = new WebSocket(url, { headers: { origin: EXTENSION } } as unknown as string[]);
    const frames: Record<string, unknown>[] = [];
    const closed = new Promise<number>((resolve) => {
      ws.onclose = (e) => resolve(e.code);
    });
    const welcomed = new Promise<void>((resolve) => {
      ws.onmessage = (e) => {
        frames.push(JSON.parse(String(e.data)) as Record<string, unknown>);
        if (frames.at(-1)?.t === "welcome") resolve();
      };
    });
    ws.onopen = () =>
      ws.send(
        JSON.stringify({ t: "hello", token, version: 1, tabs: [{ id: 3, title: "X", url: "https://x.com/home" }] }),
      );
    await welcomed;
    const [me] = await t.db.select().from(schema.users).where(eq(schema.users.email, "owner@example.com"));
    expect(t.engine.chromeHub.linksOf(org.orgId, me?.id ?? "")).toMatchObject([{ linkId, tabs: [{ id: "3" }] }]);
    await owner(`/api/app/organizations/${org.orgId}/chrome/links/${linkId}`, { method: "DELETE" });
    expect(await closed).toBe(4401);
  } finally {
    server.stop(true);
  }
});
