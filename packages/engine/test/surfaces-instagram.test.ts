import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  createMemoryRateLimiter,
  InstagramError,
  type InstagramEvent,
  type InstagramMessaging,
} from "@cyryx-orbit/adapters";
import { eq, schema } from "@cyryx-orbit/db";
import {
  confirmLink,
  createInstagramToken,
  handleInstagramEvent,
  type InstagramDeps,
  type InstagramToken,
  insertMessage,
  instagramTextOf,
  keplerFor,
  listLinks,
  listSurfaceDeliveries,
  mintLinkCode,
  pushInstagramDelivery,
  queueSurfaceDelivery,
  SURFACE_PUSH_JOB,
  setInstagram,
  setSurface,
} from "../src";
import { type Fixture, setup } from "./fixtures";

const { messages, surfaceLinks, surfaceDeliveries, outbox, agentRuns, instanceSecrets } = schema;

const IGSID = "17841400000000001";
const INSTAGRAM = { username: "orbitteam", openUrl: "https://ig.me/m/orbitteam?ref={text}" };

/** Meta's Instagram API as the tests need it: recorded sends and actions, a profile, a refresh. */
function fakeInstagram() {
  const sent: { to: string; text?: string; type?: string; url?: string }[] = [];
  const actions: string[] = [];
  let sendFails: InstagramError | null = null;
  const refreshed: string[] = [];
  const api: InstagramMessaging = {
    async sendText(_token, input) {
      if (sendFails) throw sendFails;
      sent.push({ to: input.to, text: input.text });
      return `mid.${sent.length}`;
    },
    async sendAttachment(_token, input) {
      sent.push({ to: input.to, type: input.type, url: input.url });
      return `mid.${sent.length}`;
    },
    async action(_token, input) {
      actions.push(input.action);
    },
    async me() {
      return { id: "1784", username: "orbitteam" };
    },
    async profile() {
      return { username: "ana.souza", name: "Ana Souza" };
    },
    async refresh(token) {
      refreshed.push(token);
      return { token: `${token}-r${refreshed.length}`, expiresInS: 5_184_000 };
    },
    async download() {
      return { bytes: new Uint8Array([1, 2, 3]), type: "image/jpeg" };
    },
  };
  return {
    api,
    sent,
    actions,
    refreshed,
    sendFailsWith: (e: InstagramError | null) => {
      sendFails = e;
    },
  };
}

let f: Fixture;
let ig: ReturnType<typeof fakeInstagram>;

beforeEach(async () => {
  f = await setup({ rightHand: true });
  ig = fakeInstagram();
  setInstagram(INSTAGRAM);
});
afterEach(async () => {
  setInstagram(null);
  setSurface(null);
  await f.close();
});

const fixedToken: InstagramToken = { current: async () => "IGAA-token", refreshIfDue: async () => false };

const deps = (): InstagramDeps => ({
  db: f.db,
  pubsub: f.pubsub,
  judge: f.context.judge,
  artifacts: f.artifactDeps,
  voice: null,
  rateLimiter: createMemoryRateLimiter(),
  instagram: ig.api,
  token: fixedToken,
  mediaLink: async (_orgId, id) => `https://orbit.example.com/api/connector-media/${id}`,
});

const event = (over: Partial<InstagramEvent> = {}): InstagramEvent => ({
  sender: IGSID,
  recipient: "1784",
  timestamp: 1_796_000_000,
  kind: "message",
  mid: `mid.in.${crypto.randomUUID()}`,
  text: "What's on today?",
  attachments: [],
  ref: null,
  echo: false,
  deleted: false,
  ...over,
});

/** The person's messages posted from Instagram. */
async function fromInstagram() {
  const rows = await f.db.select().from(messages).where(eq(messages.orgId, f.org.id));
  return rows.filter((m) => (m.meta.via as { surface?: string } | undefined)?.surface === "instagram");
}

/** The code made in the app arrives on Instagram (as the link's ref), then the person confirms the sender. */
async function link(d = deps()) {
  const minted = await mintLinkCode(f.db, f.owner.id, f.org.id, "instagram");
  expect(minted.openUrl).toBe(`https://ig.me/m/orbitteam?ref=${encodeURIComponent(minted.code)}`);
  await handleInstagramEvent(d, event({ kind: "referral", mid: null, text: null, ref: minted.code }));
  const [pending] = await listLinks(f.db, f.owner.id, "instagram");
  if (!pending) throw new Error("not claimed");
  return confirmLink({ db: f.db, pubsub: f.pubsub }, f.owner.id, pending.id);
}

test("a code from the app, handed over by the ig.me link, makes a pending link the person confirms in the app", async () => {
  const minted = await mintLinkCode(f.db, f.owner.id, f.org.id, "instagram");
  await handleInstagramEvent(deps(), event({ kind: "referral", mid: null, text: null, ref: minted.code }));
  const [pending] = await listLinks(f.db, f.owner.id, "instagram");
  expect(pending).toMatchObject({ status: "pending", display: "@ana.souza", profileName: "Ana Souza" });
  // The sender hears to confirm in the app, in the person's language.
  expect(ig.sent.at(-1)?.text).toContain("confirm");
  // The bridge's own list doesn't show it.
  expect(await listLinks(f.db, f.owner.id)).toEqual([]);

  const view = await confirmLink({ db: f.db, pubsub: f.pubsub }, f.owner.id, pending?.id ?? "");
  expect(view.status).toBe("active");
  // The "linked" line is the server's to send: queued as a push.
  const [said] = await f.db.select().from(surfaceDeliveries).where(eq(surfaceDeliveries.kind, "linked"));
  const jobs = await f.db.select().from(outbox).where(eq(outbox.kind, SURFACE_PUSH_JOB));
  expect(jobs.map((j) => j.payload.deliveryId)).toEqual([said?.id]);
  expect(await pushInstagramDelivery(deps(), said?.id ?? "")).toBe("sent");
  const kepler = await keplerFor(f.db, f.org.id);
  expect(ig.sent.at(-1)).toEqual({ to: IGSID, text: expect.stringContaining(kepler?.name ?? "?") });
});

test("a code typed as a message works too; a wrong one, or one made for the bridge, is gone", async () => {
  await handleInstagramEvent(deps(), event({ text: "ABCDEFGH" }));
  expect(ig.sent.at(-1)?.text).toContain("wrong or expired");
  // A code made for the bridge doesn't link Instagram.
  setSurface({ id: "example chat", name: "Example Chat", openUrl: "https://chat.example.com/?t={text}", only: null });
  const bridge = await mintLinkCode(f.db, f.owner.id, f.org.id);
  await handleInstagramEvent(deps(), event({ text: bridge.code }));
  expect(await listLinks(f.db, f.owner.id, "instagram")).toEqual([]);
  expect(ig.sent.at(-1)?.text).toContain("wrong or expired");

  const minted = await mintLinkCode(f.db, f.owner.id, f.org.id, "instagram");
  await handleInstagramEvent(deps(), event({ text: ` ${minted.code.toLowerCase()} ` }));
  expect(await listLinks(f.db, f.owner.id, "instagram")).toHaveLength(1);
});

test("someone with no link hears how to link, once a day; echoes and deleted messages are skipped", async () => {
  const d = deps();
  await handleInstagramEvent(d, event());
  await handleInstagramEvent(d, event());
  expect(ig.sent).toHaveLength(1);
  expect(ig.sent[0]?.text).toContain("Settings");
  await handleInstagramEvent(d, event({ sender: "999", echo: true }));
  await handleInstagramEvent(d, event({ sender: "998", deleted: true }));
  expect(ig.sent).toHaveLength(1);
  expect(await fromInstagram()).toEqual([]);
});

test("a linked sender's message is posted as their words in their DM with the right hand, once", async () => {
  await link();
  const m = event({ attachments: [{ type: "image", url: "https://scontent.cdninstagram.com/p.jpg" }] });
  await handleInstagramEvent(deps(), m);
  await handleInstagramEvent(deps(), m);
  const posted = await fromInstagram();
  expect(posted).toHaveLength(1);
  expect(posted[0]?.body).toBe("What's on today?");
  expect(posted[0]?.authorUserId).toBe(f.owner.id);
  expect(ig.actions).toContain("typing_on");
  const kepler = await keplerFor(f.db, f.org.id);
  const [run] = await f.db
    .select()
    .from(agentRuns)
    .where(eq(agentRuns.triggerMessageId, posted[0]?.id ?? ""));
  expect(run?.agentId).toBe(kepler?.id);
});

test("stop ends the link from Instagram", async () => {
  await link();
  await handleInstagramEvent(deps(), event({ text: " Stop " }));
  expect(await f.db.select().from(surfaceLinks)).toHaveLength(0);
  expect(ig.sent.at(-1)?.text).toMatch(/Unlinked|Desvinculado/);
});

/** The person writes on Instagram, and the right hand's run on it replies with `body`. */
async function askAndReply(body: string) {
  await link();
  await handleInstagramEvent(deps(), event());
  const [asked] = await fromInstagram();
  if (!asked) throw new Error("not asked");
  const kepler = await keplerFor(f.db, f.org.id);
  if (!kepler) throw new Error("no right hand");
  const [run] = await f.db.select().from(agentRuns).where(eq(agentRuns.triggerMessageId, asked.id));
  if (!run) throw new Error("no run");
  await f.db.update(agentRuns).set({ status: "done" }).where(eq(agentRuns.id, run.id));
  return insertMessage(f.db, {
    orgId: f.org.id,
    channelId: asked.channelId,
    author: { type: "agent", agentId: kepler.id, runId: run.id, hop: 1 },
    body,
  });
}

test("the right hand's reply goes back to Instagram as plain text, pushed by the server", async () => {
  const replied = await askAndReply("**Three** meetings today. See [the board](https://example.com/b).");
  expect(await queueSurfaceDelivery(f.db, f.org.id, replied.id)).toBe(true);
  const [delivery] = await f.db.select().from(surfaceDeliveries).where(eq(surfaceDeliveries.kind, "reply"));
  if (!delivery) throw new Error("no delivery");
  setSurface({ id: "example chat", name: "Example Chat", openUrl: "https://chat.example.com/?t={text}", only: null });
  expect(await listSurfaceDeliveries({ db: f.db }, 10)).toEqual([]);
  ig.sent.length = 0;
  expect(await pushInstagramDelivery(deps(), delivery.id)).toBe("sent");
  expect(ig.sent).toEqual([{ to: IGSID, text: "Three meetings today. See the board (https://example.com/b)." }]);
  expect(await pushInstagramDelivery(deps(), delivery.id)).toBe("skipped");
});

test("past Meta's 24 hours a reply falls back to the app; a send that may have gone through isn't repeated", async () => {
  const replied = await askAndReply("Done.");
  await queueSurfaceDelivery(f.db, f.org.id, replied.id);
  const [delivery] = await f.db.select().from(surfaceDeliveries).where(eq(surfaceDeliveries.kind, "reply"));
  if (!delivery) throw new Error("no delivery");
  ig.sendFailsWith(new InstagramError("retryable", 503, null));
  await expect(pushInstagramDelivery(deps(), delivery.id)).rejects.toThrow();
  ig.sendFailsWith(new InstagramError("window", 400, 10, 2534022));
  expect(await pushInstagramDelivery(deps(), delivery.id)).toBe("unsent");
  const [closed] = await f.db.select().from(surfaceDeliveries).where(eq(surfaceDeliveries.id, delivery.id));
  expect(closed?.outcome).toBe("unsent");
});

test("a reply's text for Instagram: no marks, a question's choices numbered, a card's link to the app", () => {
  const text = instagramTextOf({
    id: "d",
    kind: "reply",
    linkId: "l",
    externalId: IGSID,
    orgId: "o",
    orgName: "Org",
    locale: "pt-BR",
    createdAt: new Date().toISOString(),
    messageId: "m",
    inReplyTo: null,
    text: "## Plan\n*today* and `code`",
    files: [],
    media: null,
    card: { kind: "approval" as never, url: "https://app.example.com/x" },
    choices: ["Yes", "No"],
    nudge: null,
  });
  expect(text).toBe("Plan\ntoday and code\n\n1. Yes\n2. No\n\nAbrir no Orbit: https://app.example.com/x");
});

test("the account's token refreshes once a week and keeps the refreshed one sealed; a new env token starts over", async () => {
  let now = Date.parse("2026-12-01T00:00:00Z");
  const make = (envToken: string) =>
    createInstagramToken({
      db: f.db,
      keyWrapper: f.keyWrapper,
      keyWrappers: [f.keyWrapper],
      envToken,
      instagram: ig.api,
      now: () => now,
    });
  const token = make("IGAA-first");
  expect(await token.current()).toBe("IGAA-first");
  // Its age unknown: refreshed at once.
  expect(await token.refreshIfDue()).toBe(true);
  expect(await token.current()).toBe("IGAA-first-r1");
  const [row] = await f.db.select().from(instanceSecrets).where(eq(instanceSecrets.name, "instagram_token"));
  expect(JSON.stringify(row)).not.toContain("IGAA-first");
  now += 3 * 86_400_000;
  expect(await make("IGAA-first").refreshIfDue()).toBe(false);
  expect(await make("IGAA-first").current()).toBe("IGAA-first-r1");
  now += 5 * 86_400_000;
  expect(await make("IGAA-first").refreshIfDue()).toBe(true);
  expect(ig.refreshed).toEqual(["IGAA-first", "IGAA-first-r1"]);
  // The operator set a new token: the stored one grew from the old, so the new one is used.
  expect(await make("IGAA-second").current()).toBe("IGAA-second");
});

test("Unified login's system-user token never refreshes and stays as the environment set it", async () => {
  const before = ig.refreshed.length;
  const token = createInstagramToken({
    db: f.db,
    keyWrapper: f.keyWrapper,
    keyWrappers: [f.keyWrapper],
    envToken: "EAAG-system-user",
    instagram: { ...ig.api, unified: true },
  });
  expect(await token.refreshIfDue()).toBe(false);
  expect(await token.refreshIfDue(new Date(Date.now() + 90 * 86_400_000))).toBe(false);
  expect(await token.current()).toBe("EAAG-system-user");
  expect(ig.refreshed.length).toBe(before);
});
