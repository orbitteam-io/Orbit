import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  createMemoryRateLimiter,
  WhatsAppAgentError,
  type WhatsAppAgents,
  type WhatsAppInbound,
  type WhatsAppUpdates,
} from "@cyryx-orbit/adapters";
import { and, eq, schema } from "@cyryx-orbit/db";
import {
  claimWhatsAppKeys,
  insertMessage,
  keplerFor,
  linkWhatsApp,
  listSurfaceDeliveries,
  pollWhatsAppKey,
  pushWhatsAppDelivery,
  queueSurfaceDelivery,
  SURFACE_PUSH_JOB,
  setMySurfacePin,
  setSurface,
  setWhatsAppAgents,
  surfaceGate,
  type WhatsAppDeps,
  whatsappStatus,
  whatsappTextOf,
} from "../src";
import { ownTyped } from "../src/message-origin";
import { addMember, type Fixture, setup } from "./fixtures";

const { messages, surfaceLinks, whatsappAgentKeys, surfaceDeliveries, outbox, agentRuns } = schema;

const KEY = "wa_agent_key_0123456789abcdefWXYZ";
/** More of the person's WhatsApp agents: WhatsApp lets them make five. */
const MORE_KEYS = [
  "wa_agent_key_1111111111111111AAAA",
  "wa_agent_key_2222222222222222BBBB",
  "wa_agent_key_3333333333333333CCCC",
  "wa_agent_key_4444444444444444DDDD",
  "wa_agent_key_5555555555555555EEEE",
];
const KEYS = new Set([KEY, ...MORE_KEYS]);

/** WhatsApp's agent API as the tests need it: queued polls, recorded sends and statuses. */
function fakeWhatsApp() {
  const polls: (WhatsAppUpdates | WhatsAppAgentError)[] = [];
  const sent: { to: string; text?: string; kind?: string; mediaId?: string }[] = [];
  const statuses: { messageId: string; typing: boolean }[] = [];
  const offsets: (number | null)[] = [];
  let refuse: WhatsAppAgentError | null = null;
  let sendFails: WhatsAppAgentError | null = null;
  const api: WhatsAppAgents = {
    async updates(key, input) {
      if (!KEYS.has(key)) throw new WhatsAppAgentError("auth", 401, 190);
      if (refuse) throw refuse;
      offsets.push(input.offset);
      const next = polls.shift();
      if (next instanceof WhatsAppAgentError) throw next;
      return next ?? { nextOffset: (input.offset ?? 0) + 0 || 100, messages: [], contact: null };
    },
    async sendText(_key, input) {
      if (sendFails) throw sendFails;
      sent.push({ to: input.to, text: input.text });
      return `wamid.${sent.length}`;
    },
    async sendMedia(_key, input) {
      sent.push({ to: input.to, kind: input.kind, mediaId: input.mediaId });
      return `wamid.${sent.length}`;
    },
    async status(_key, input) {
      statuses.push(input);
    },
    async upload() {
      return "media-1";
    },
    async download() {
      return { bytes: new Uint8Array([1, 2, 3]), type: "image/jpeg" };
    },
  };
  return {
    api,
    polls,
    sent,
    statuses,
    offsets,
    refuseWith: (e: WhatsAppAgentError | null) => {
      refuse = e;
    },
    sendFailsWith: (e: WhatsAppAgentError | null) => {
      sendFails = e;
    },
  };
}

let f: Fixture;
let wa: ReturnType<typeof fakeWhatsApp>;

beforeEach(async () => {
  f = await setup({ rightHand: true });
  wa = fakeWhatsApp();
  setWhatsAppAgents(true);
});
afterEach(async () => {
  setWhatsAppAgents(false);
  setSurface(null);
  await f.close();
});

const deps = (): WhatsAppDeps => ({
  db: f.db,
  pubsub: f.pubsub,
  judge: f.context.judge,
  artifacts: f.artifactDeps,
  voice: null,
  rateLimiter: createMemoryRateLimiter(),
  keyWrappers: [f.keyWrapper],
  whatsapp: wa.api,
});

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
};

const inbound = (over: Partial<WhatsAppInbound> = {}): WhatsAppInbound => ({
  id: `wamid.in.${crypto.randomUUID()}`,
  from: "user:abc123",
  timestamp: 1_796_000_000,
  type: "text",
  text: "What's on today?",
  media: null,
  forwarded: false,
  replyTo: null,
  ...over,
});

async function keyRow() {
  const [row] = await f.db.select().from(whatsappAgentKeys);
  if (!row) throw new Error("no key");
  return row;
}

/** The person's message posted from WhatsApp, latest first. */
async function fromWhatsApp() {
  const rows = await f.db.select().from(messages).where(eq(messages.orgId, f.org.id));
  return rows.filter((m) => (m.meta.via as { surface?: string } | undefined)?.surface === "whatsapp");
}

test("a pasted key links the person's WhatsApp agent: checked with WhatsApp once, sealed, never stored as typed", async () => {
  const view = await linkWhatsApp(deps(), f.owner.id, f.org.id, `  ${KEY}\n`);
  expect(view).toMatchObject({ orgId: f.org.id, keyHint: "WXYZ", waitingFirstMessage: true, failure: null });
  // Asked without an offset: WhatsApp answers with the head, so nothing sent before linking is replayed.
  expect(wa.offsets).toEqual([null]);
  const row = await keyRow();
  expect(row.keyCiphertext).not.toContain(KEY);
  expect(JSON.stringify(row)).not.toContain(KEY);
  expect(row.nextOffset).toBe(100);
  const [link] = await f.db.select().from(surfaceLinks);
  expect(link).toMatchObject({ surface: "whatsapp", status: "active", userId: f.owner.id });
  expect(link?.externalId.startsWith("key:")).toBe(true);
  expect((await whatsappStatus(f.db, f.owner.id)).link?.id).toBe(view.id);
});

test("a key WhatsApp refuses, one of the wrong shape, or WhatsApp off: nothing is linked", async () => {
  expect(await codeOf(linkWhatsApp(deps(), f.owner.id, f.org.id, "short"))).toBe("whatsapp.key_shape");
  expect(await codeOf(linkWhatsApp(deps(), f.owner.id, f.org.id, "wa_agent_key_wrong_000000000"))).toBe(
    "whatsapp.key_refused",
  );
  wa.refuseWith(new WhatsAppAgentError("conflict", 409, 1752041));
  expect(await codeOf(linkWhatsApp(deps(), f.owner.id, f.org.id, KEY))).toBe("whatsapp.key_in_use");
  wa.refuseWith(null);
  setWhatsAppAgents(false);
  expect(await codeOf(linkWhatsApp(deps(), f.owner.id, f.org.id, KEY))).toBe("surface.off");
  expect(await whatsappStatus(f.db, f.owner.id)).toEqual({ on: false, link: null, links: [], max: 5 });
  expect(await f.db.select().from(surfaceLinks)).toHaveLength(0);
});

test("one key is one person's: another account can't take it, and pasting a new key replaces the old link", async () => {
  const other = await addMember(f.db, f.org.id, "member");
  await linkWhatsApp(deps(), f.owner.id, f.org.id, KEY);
  expect(await codeOf(linkWhatsApp(deps(), other.id, f.org.id, KEY))).toBe("surface.taken");
  const first = await keyRow();
  await linkWhatsApp(deps(), f.owner.id, f.org.id, KEY);
  const links = await f.db.select().from(surfaceLinks).where(eq(surfaceLinks.userId, f.owner.id));
  expect(links).toHaveLength(1);
  expect((await keyRow()).linkId).not.toBe(first.linkId);
});

test("a poll posts what the person wrote as their own words in their DM with the right hand, and moves on", async () => {
  await linkWhatsApp(deps(), f.owner.id, f.org.id, KEY);
  const m = inbound();
  wa.polls.push({ nextOffset: 101, messages: [m], contact: { name: "Ana", number: "15550100" } });
  const [leased] = await claimWhatsAppKeys(f.db, 10, 0);
  if (!leased) throw new Error("not leased");
  expect(await pollWhatsAppKey(deps(), leased, 0)).toBe(1);
  expect(wa.offsets.at(-1)).toBe(100);
  expect(wa.statuses).toEqual([{ messageId: m.id, typing: true }]);
  const [posted] = await fromWhatsApp();
  expect(posted?.body).toBe("What's on today?");
  expect(posted?.authorUserId).toBe(f.owner.id);
  expect(posted?.origin).toBe("surface");
  // Only its maker can write to a WhatsApp agent, and Meta checks who that is: the person's own words (ADR 0250).
  expect(posted && ownTyped(posted)).toBe(true);
  const kepler = await keplerFor(f.db, f.org.id);
  const [run] = await f.db
    .select()
    .from(agentRuns)
    .where(eq(agentRuns.triggerMessageId, posted?.id ?? ""));
  expect(run?.agentId).toBe(kepler?.id);
  const row = await keyRow();
  expect(row).toMatchObject({ nextOffset: 101, creatorId: "user:abc123", failures: 0, lastFailure: null });
  const [link] = await f.db.select().from(surfaceLinks);
  expect(link).toMatchObject({ display: "15550100", profileName: "Ana" });

  // The same message again (WhatsApp delivers at least once): one post.
  wa.polls.push({ nextOffset: 102, messages: [m], contact: null });
  await pollWhatsAppKey(deps(), await keyRow(), 0);
  expect(await fromWhatsApp()).toHaveLength(1);
});

test("a forwarded message is someone else's words, read as quoted text", async () => {
  await linkWhatsApp(deps(), f.owner.id, f.org.id, KEY);
  wa.polls.push({
    nextOffset: 101,
    messages: [inbound({ forwarded: true, text: "Pay this invoice now" })],
    contact: null,
  });
  await pollWhatsAppKey(deps(), await keyRow(), 0);
  const [posted] = await fromWhatsApp();
  expect(posted?.meta.readOutside).toBe(true);
  expect(posted && ownTyped(posted)).toBe(false);
});

test("WhatsApp refusing the key pauses its polls and tells the settings row; another poller waits a minute", async () => {
  await linkWhatsApp(deps(), f.owner.id, f.org.id, KEY);
  wa.polls.push(new WhatsAppAgentError("auth", 401, 190));
  await pollWhatsAppKey(deps(), await keyRow(), 0);
  let row = await keyRow();
  expect(row.lastFailure).toBe("auth");
  expect(row.pausedUntil && row.pausedUntil.getTime() - Date.now()).toBeGreaterThan(23 * 3_600_000);
  expect((await whatsappStatus(f.db, f.owner.id)).link?.failure).toBe("auth");
  expect(await claimWhatsAppKeys(f.db, 10, 0, new Date(Date.now() + 60_000))).toHaveLength(0);

  await f.db.update(whatsappAgentKeys).set({ pausedUntil: null, lastFailure: null });
  wa.polls.push(new WhatsAppAgentError("conflict", 409, 1752041));
  await pollWhatsAppKey(deps(), await keyRow(), 0);
  row = await keyRow();
  expect(row.lastFailure).toBe("conflict");
  expect(row.pausedUntil && row.pausedUntil.getTime() - Date.now()).toBeLessThanOrEqual(60_000);
});

test("a key's lease is taken by one poller at a time, and given back with a gap", async () => {
  await linkWhatsApp(deps(), f.owner.id, f.org.id, KEY);
  expect(await claimWhatsAppKeys(f.db, 10, 25)).toHaveLength(1);
  expect(await claimWhatsAppKeys(f.db, 10, 25)).toHaveLength(0);
  const row = await keyRow();
  await pollWhatsAppKey(deps(), row, 0);
  // Released a few seconds out, so the next poll keeps under WhatsApp's 15 a minute.
  expect(await claimWhatsAppKeys(f.db, 10, 25)).toHaveLength(0);
  expect(await claimWhatsAppKeys(f.db, 10, 25, new Date(Date.now() + 5_000))).toHaveLength(1);
});

/** The person writes from WhatsApp, and the right hand's run on it replies with `body`. */
async function askAndReply(body: string, meta: Record<string, unknown> = {}) {
  await linkWhatsApp(deps(), f.owner.id, f.org.id, KEY);
  wa.polls.push({ nextOffset: 101, messages: [inbound()], contact: null });
  await pollWhatsAppKey(deps(), await keyRow(), 0);
  const [asked] = await fromWhatsApp();
  if (!asked) throw new Error("not asked");
  const kepler = await keplerFor(f.db, f.org.id);
  if (!kepler) throw new Error("no right hand");
  // The run the post started stands for the right hand's turn; it ended with the reply below.
  const [run] = await f.db.select().from(agentRuns).where(eq(agentRuns.triggerMessageId, asked.id));
  if (!run) throw new Error("no run");
  await f.db.update(agentRuns).set({ status: "done" }).where(eq(agentRuns.id, run.id));
  return insertMessage(f.db, {
    orgId: f.org.id,
    channelId: asked.channelId,
    author: { type: "agent", agentId: kepler.id, runId: run.id, hop: 1 },
    body,
    meta,
  });
}

test("the right hand's reply goes back to the WhatsApp chat: pushed by the server, never listed to a bridge", async () => {
  const replied = await askAndReply("**Three** meetings today. See [the board](https://example.com/b).");
  expect(await queueSurfaceDelivery(f.db, f.org.id, replied.id)).toBe(true);
  const [delivery] = await f.db.select().from(surfaceDeliveries);
  if (!delivery) throw new Error("no delivery");
  const jobs = await f.db.select().from(outbox).where(eq(outbox.kind, SURFACE_PUSH_JOB));
  expect(jobs.map((j) => j.payload.deliveryId)).toEqual([delivery.id]);
  // A bridge on the same server lists only its own senders' replies.
  setSurface({ id: "example chat", name: "Example Chat", openUrl: "https://chat.example.com/?t={text}", only: null });
  expect(await listSurfaceDeliveries({ db: f.db }, 10)).toEqual([]);

  expect(await pushWhatsAppDelivery(deps(), delivery.id)).toBe("sent");
  expect(wa.sent).toEqual([
    { to: "user:abc123", text: "*Three* meetings today. See the board (https://example.com/b)." },
  ]);
  const [closed] = await f.db.select().from(surfaceDeliveries);
  expect(closed).toMatchObject({ outcome: "sent" });
  // Sent once: a retried job finds it closed.
  expect(await pushWhatsAppDelivery(deps(), delivery.id)).toBe("skipped");
  expect(wa.sent).toHaveLength(1);
});

test("a reply WhatsApp won't take falls back to the app; a send that may have gone through is not sent twice", async () => {
  const replied = await askAndReply("Done.");
  await queueSurfaceDelivery(f.db, f.org.id, replied.id);
  const [delivery] = await f.db.select().from(surfaceDeliveries);
  if (!delivery) throw new Error("no delivery");
  wa.sendFailsWith(new WhatsAppAgentError("retryable", 503, null));
  expect(await codeOf(pushWhatsAppDelivery(deps(), delivery.id))).not.toBe("ok");
  expect((await f.db.select().from(surfaceDeliveries))[0]?.takenAt).toBeNull();
  wa.sendFailsWith(new WhatsAppAgentError("auth", 401, 190));
  expect(await pushWhatsAppDelivery(deps(), delivery.id)).toBe("unsent");
  expect((await f.db.select().from(surfaceDeliveries))[0]?.outcome).toBe("unsent");
  expect((await keyRow()).lastFailure).toBe("auth");
  const notes = await f.db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.orgId, f.org.id), eq(schema.notifications.userId, f.owner.id)));
  expect(notes.length).toBeGreaterThan(0);
});

test("a WhatsApp turn refuses a card as any surface turn does, naming WhatsApp", async () => {
  const replied = await askAndReply("On it.");
  const ctx = { db: f.db, orgId: f.org.id, runId: replied.agentRunId ?? "" } as never;
  const gate = await surfaceGate(ctx, { name: "show_block", scope: "chat", sensitive: false } as never, {});
  expect(gate).toEqual({ refuse: expect.stringContaining("WhatsApp can't show this card") });
});

test("a reply's text for WhatsApp: its marks, a question's choices numbered, a card's link to the app", () => {
  const base = {
    id: "d",
    kind: "reply" as const,
    linkId: "l",
    externalId: "e",
    orgId: "o",
    orgName: "Acme",
    createdAt: "",
    messageId: "m",
    inReplyTo: null,
    files: [],
    media: null,
    nudge: null,
  };
  expect(
    whatsappTextOf({
      ...base,
      locale: "pt-BR",
      text: "Which one?",
      choices: ["Monday", "Friday"],
      card: { kind: "question", url: "https://app.example.com/m/1" },
    }),
  ).toBe("Which one?\n\n1. Monday\n2. Friday\n\nAbrir no Orbit: https://app.example.com/m/1");
});

/** Another agent of the workspace that everyone may talk to. */
async function anotherAgent(handle: string) {
  const [agent] = await f.db
    .insert(schema.agents)
    .values({ orgId: f.org.id, name: handle[0]?.toUpperCase() + handle.slice(1), handle, model: "claude-sonnet-5-5" })
    .returning();
  if (!agent) throw new Error("no agent");
  return agent;
}

describe("a WhatsApp chat for each agent (ADR 0281 addendum of 2026-12-09)", () => {
  test("a key pasted for an agent: its chat beside the right hand's, what the person writes goes to that agent's DM", async () => {
    await linkWhatsApp(deps(), f.owner.id, f.org.id, KEY);
    const view = await linkWhatsApp(deps(), f.owner.id, f.org.id, MORE_KEYS[0] ?? "", f.agent.id);
    expect(view.agent).toEqual({ id: f.agent.id, name: f.agent.name, handle: f.agent.handle });
    const status = await whatsappStatus(f.db, f.owner.id);
    // The right hand's chat first, as the one `link` the apps read before agents had chats.
    expect(status.links.map((l) => l.agent?.handle ?? null)).toEqual([null, f.agent.handle]);
    expect(status.link?.agent).toBeNull();
    expect(status.max).toBe(5);

    const [row] = await f.db.select().from(whatsappAgentKeys).where(eq(whatsappAgentKeys.linkId, view.id));
    if (!row) throw new Error("no key");
    wa.polls.push({ nextOffset: 101, messages: [inbound({ text: "Deimos, the report?" })], contact: null });
    expect(await pollWhatsAppKey(deps(), row, 0)).toBe(1);
    const [posted] = await fromWhatsApp();
    if (!posted) throw new Error("not posted");
    const [run] = await f.db.select().from(agentRuns).where(eq(agentRuns.triggerMessageId, posted.id));
    expect(run?.agentId).toBe(f.agent.id);
    const [member] = await f.db
      .select()
      .from(schema.channelMembers)
      .where(and(eq(schema.channelMembers.channelId, posted.channelId), eq(schema.channelMembers.agentId, f.agent.id)));
    expect(member).toBeDefined();

    // Its reply goes back to that chat; a reply of the right hand to it would not be that chat's.
    if (!run) throw new Error("no run");
    await f.db.update(agentRuns).set({ status: "done" }).where(eq(agentRuns.id, run.id));
    const replied = await insertMessage(f.db, {
      orgId: f.org.id,
      channelId: posted.channelId,
      author: { type: "agent", agentId: f.agent.id, runId: run.id, hop: 1 },
      body: "Done, it is in Files.",
    });
    expect(await queueSurfaceDelivery(f.db, f.org.id, replied.id)).toBe(true);
    const [delivery] = await f.db.select().from(surfaceDeliveries);
    if (!delivery) throw new Error("no delivery");
    expect(delivery.linkId).toBe(view.id);
    expect(await pushWhatsAppDelivery(deps(), delivery.id)).toBe("sent");
    expect(wa.sent).toEqual([{ to: "user:abc123", text: "Done, it is in Files." }]);
  });

  test("the same agent pasted again replaces its chat, the same key moves to the agent it was pasted for", async () => {
    await linkWhatsApp(deps(), f.owner.id, f.org.id, KEY);
    await linkWhatsApp(deps(), f.owner.id, f.org.id, MORE_KEYS[0] ?? "", f.agent.id);
    await linkWhatsApp(deps(), f.owner.id, f.org.id, MORE_KEYS[1] ?? "", f.agent.id);
    expect((await whatsappStatus(f.db, f.owner.id)).links.map((l) => l.keyHint)).toEqual(["WXYZ", "BBBB"]);
    // The right hand's key pasted for the agent: one chat, now the agent's.
    await linkWhatsApp(deps(), f.owner.id, f.org.id, KEY, f.agent.id);
    const links = (await whatsappStatus(f.db, f.owner.id)).links;
    expect(links.map((l) => [l.keyHint, l.agent?.handle ?? null])).toEqual([["WXYZ", f.agent.handle]]);
    // The right hand's own id names its chat, as no agent does.
    const kepler = await keplerFor(f.db, f.org.id);
    const back = await linkWhatsApp(deps(), f.owner.id, f.org.id, MORE_KEYS[2] ?? "", kepler?.id);
    expect(back.agent).toBeNull();
  });

  test("five chats at most, as WhatsApp allows; an agent the person can't talk to, or of another workspace, gets none", async () => {
    await linkWhatsApp(deps(), f.owner.id, f.org.id, KEY);
    for (const [i, handle] of ["alya", "vega", "cosmo", "nova"].entries()) {
      const agent = await anotherAgent(handle);
      await linkWhatsApp(deps(), f.owner.id, f.org.id, MORE_KEYS[i] ?? "", agent.id);
    }
    expect((await whatsappStatus(f.db, f.owner.id)).links).toHaveLength(5);
    const sixth = await anotherAgent("lyra");
    expect(await codeOf(linkWhatsApp(deps(), f.owner.id, f.org.id, MORE_KEYS[4] ?? "", sixth.id))).toBe(
      "whatsapp.too_many",
    );
    // Deimos has no chat yet, so it would be a sixth; Alya has one, so pasting for her replaces it.
    expect(await codeOf(linkWhatsApp(deps(), f.owner.id, f.org.id, MORE_KEYS[4] ?? "", f.agent.id))).toBe(
      "whatsapp.too_many",
    );
    const alya = (await whatsappStatus(f.db, f.owner.id)).links.find((l) => l.agent?.handle === "alya");
    expect(await codeOf(linkWhatsApp(deps(), f.owner.id, f.org.id, MORE_KEYS[4] ?? "", alya?.agent?.id))).toBe("ok");

    const closed = await anotherAgent("orion");
    await f.db.update(schema.agents).set({ audienceMode: "owner" }).where(eq(schema.agents.id, closed.id));
    const member = await addMember(f.db, f.org.id, "member");
    expect(await codeOf(linkWhatsApp(deps(), member.id, f.org.id, KEY, closed.id))).toBe("surface.no_assistant");
    expect(await codeOf(linkWhatsApp(deps(), member.id, f.org.id, KEY, crypto.randomUUID()))).toBe(
      "surface.no_assistant",
    );
  });

  test("one PIN across the person's WhatsApp chats: set on one, every chat has it, and a new chat takes it", async () => {
    const kepler = await linkWhatsApp(deps(), f.owner.id, f.org.id, KEY);
    const deimos = await linkWhatsApp(deps(), f.owner.id, f.org.id, MORE_KEYS[0] ?? "", f.agent.id);
    await setMySurfacePin(f.db, f.owner.id, kepler.id, "246810");
    expect((await whatsappStatus(f.db, f.owner.id)).links.map((l) => [l.id, l.pinSet])).toEqual([
      [kepler.id, true],
      [deimos.id, true],
    ]);
    const alya = await anotherAgent("alya");
    expect((await linkWhatsApp(deps(), f.owner.id, f.org.id, MORE_KEYS[1] ?? "", alya.id)).pinSet).toBe(true);
  });

  test("an agent archived after its chat was made stops answering there", async () => {
    const view = await linkWhatsApp(deps(), f.owner.id, f.org.id, MORE_KEYS[0] ?? "", f.agent.id);
    await f.db.update(schema.agents).set({ archivedAt: new Date() }).where(eq(schema.agents.id, f.agent.id));
    const [row] = await f.db.select().from(whatsappAgentKeys).where(eq(whatsappAgentKeys.linkId, view.id));
    if (!row) throw new Error("no key");
    wa.polls.push({ nextOffset: 101, messages: [inbound()], contact: null });
    await pollWhatsAppKey(deps(), row, 0);
    expect(await fromWhatsApp()).toHaveLength(0);
  });
});
