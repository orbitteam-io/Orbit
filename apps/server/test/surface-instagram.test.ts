import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import type { InstagramMessaging } from "@cyryx-orbit/adapters";
import { instagramFromConfig, setInstagram } from "@cyryx-orbit/engine";
import { type Browser, browser, createTestServer, signUp, type TestServer } from "./harness";

const APP_SECRET = "instagram-app-secret-0123456789";
const VERIFY = "instagram-verify-token-0123456789";
const IGSID = "17841400000000077";

const sent: { to: string; text?: string }[] = [];
const instagram: InstagramMessaging = {
  async sendText(_token, input) {
    sent.push(input);
    return `mid.${sent.length}`;
  },
  async sendAttachment() {
    return null;
  },
  async action() {},
  async me() {
    return { id: "1784", username: "orbitteam" };
  },
  async profile() {
    return { username: "ana.souza", name: "Ana" };
  },
  async refresh(token) {
    return { token, expiresInS: null };
  },
  async download() {
    return { bytes: new Uint8Array([1]), type: "image/jpeg" };
  },
};

let t: TestServer;
let ana: Browser;
let anaOrg: string;

beforeAll(async () => {
  t = await createTestServer({
    env: {
      ALLOW_SIGNUP: "true",
      INSTAGRAM_ACCESS_TOKEN: "IGAA-test-token-0123456789",
      INSTAGRAM_APP_SECRET: APP_SECRET,
      INSTAGRAM_VERIFY_TOKEN: VERIFY,
      INSTAGRAM_USERNAME: "orbitteam",
    },
    instagram,
  });
  setInstagram(instagramFromConfig(t.config));
  ana = browser(t);
  await signUp(ana, "ana@example.com");
  const res = await ana("/api/app/organizations", { json: { name: "Acme", context: "Acme builds rockets." } });
  anaOrg = ((await res.json()) as { organization: { id: string } }).organization.id;
});
afterAll(() => {
  setInstagram(null);
  return t.close();
});
beforeEach(() => setInstagram(instagramFromConfig(t.config)));

const signed = (body: unknown, secret = APP_SECRET) => {
  const raw = JSON.stringify(body);
  return t.app.request("/api/webhooks/instagram", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`,
    },
    body: raw,
  });
};

const referral = (ref: string) => ({
  object: "instagram",
  entry: [
    {
      id: "1784",
      time: 1,
      messaging: [{ sender: { id: IGSID }, recipient: { id: "1784" }, referral: { ref, type: "OPEN_THREAD" } }],
    },
  ],
});

test("Meta's address check answers only to the verify token", async () => {
  const ok = await t.app.request(
    `/api/webhooks/instagram?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=1158201444`,
  );
  expect(ok.status).toBe(200);
  expect(await ok.text()).toBe("1158201444");
  const wrong = await t.app.request(
    "/api/webhooks/instagram?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1158201444",
  );
  expect(wrong.status).toBe(403);
});

test("an unsigned or wrongly signed body is refused; with Instagram off the address is not there", async () => {
  expect((await signed(referral("ABCD-EFGH"), "not-the-secret")).status).toBe(401);
  setInstagram(null);
  expect((await signed(referral("ABCD-EFGH"))).status).toBe(404);
});

test("the app's Instagram row: a code, opened as the ig.me link's ref, linked once the person confirms", async () => {
  const config = (await (await ana("/api/app/auth-config")).json()) as { instagram?: boolean };
  expect(config.instagram).toBe(true);
  const before = (await (await ana("/api/app/me/surface-links?surface=instagram")).json()) as {
    surface: { name: string } | null;
    allowed: boolean;
  };
  expect(before).toMatchObject({ surface: { name: "Instagram" }, allowed: true });

  const minted = await ana(`/api/app/organizations/${anaOrg}/surface-link/code?surface=instagram`, { json: {} });
  expect(minted.status).toBe(201);
  const { code, openUrl } = (await minted.json()) as { code: string; openUrl: string };
  expect(openUrl).toBe(`https://ig.me/m/orbitteam?ref=${encodeURIComponent(code)}`);

  expect((await signed(referral(code))).status).toBe(200);
  const pending = (await (await ana("/api/app/me/surface-links?surface=instagram")).json()) as {
    links: { id: string; status: string; display: string | null }[];
  };
  expect(pending.links).toEqual([expect.objectContaining({ status: "pending", display: "@ana.souza" })]);
  // The bridge's own list stays empty (this server has no bridge).
  const bridge = (await (await ana("/api/app/me/surface-links")).json()) as { surface: unknown };
  expect(bridge.surface).toBeNull();

  const id = pending.links[0]?.id ?? "";
  const confirmed = await ana(`/api/app/me/surface-links/${id}/confirm`, { json: {} });
  expect(confirmed.status).toBe(200);
  expect(((await confirmed.json()) as { status: string }).status).toBe("active");
  expect(sent.some((m) => m.to === IGSID)).toBe(true);
});
