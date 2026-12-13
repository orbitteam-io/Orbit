import { expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { eq, schema } from "@cyryx-orbit/db";
import { channelInstallations, verifyChannel } from "../src/routes/app/master-meeting-channel";
import { roomIdentity, transition } from "../src/routes/app/master-meetings";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

const secret = "local-test-key".repeat(3);
const setup = (
  orgId = crypto.randomUUID() as string,
  agentId = crypto.randomUUID() as string,
  userId = "test-user",
) => ({
  id: "lab",
  provider: "slack" as const,
  secret,
  appId: "A1",
  tenant: "T1",
  botId: "B1",
  orgId,
  agentId,
  bindings: [{ actor: "U1", userId }],
  conversations: ["C1"],
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
});
const signed = (raw: string, teams = false, now = Date.now()) => {
  const stamp = String(Math.floor(now / 1000));
  const prefix = teams ? "x-orbit-" : "x-slack-";
  const context = teams ? "v1:lab:A1:" : "v0:";
  const signature =
    (teams ? "v1=" : "v0=") +
    createHmac("sha256", secret)
      .update(`${context + stamp}:${raw}`)
      .digest("hex");
  return new Headers({
    [`${prefix}signature`]: signature,
    [`${prefix}request-timestamp`]: stamp,
    "content-type": "application/json",
  });
};
const inbox = {
  type: "event_callback",
  api_app_id: "A1",
  team_id: "T1",
  event_id: "Ev1",
  event: {
    type: "app_mention",
    user: "U1",
    channel: "C1",
    ts: "1700000001.420000",
    thread_ts: "1700000000.420000",
    text: "Do not keep this private text",
    files: [{ url: "NO_FETCH" }],
  },
};

test("room identity ignores passcodes and rejects off-platform links and credentials", () => {
  expect(roomIdentity("https://us02web.zoom.us/j/123456789?pwd=secret")).toEqual({
    provider: "zoom",
    ref: "123456789",
  });
  expect(roomIdentity("https://meet.google.com/abc-defg-xyz?authuser=4").provider).toBe("meet");
  expect(
    roomIdentity("https://teams.microsoft.com/l/meetup-join/19%3ameeting_123%40thread.v2/0?context=x").provider,
  ).toBe("teams");
  for (const raw of [
    "https://meet.google.com.example.com/abc-defg-xyz",
    "http://zoom.us/j/123456789",
    "https://x:y@zoom.us/j/123456789",
    "https://teams.microsoft.com/l/meetup-join/%ZZZZ/0",
  ])
    expect(() => roomIdentity(raw)).toThrow();
  for (const state of ["declined", "left", "removed", "cancelled", "review"] as const)
    expect(() => transition(state, "admit")).toThrow();
});

test("channel signatures bind tenant, app, time and raw body; never follow an attachment", () => {
  const i = setup();
  expect(channelInstallations("{bad")).toEqual([]);
  expect(channelInstallations(JSON.stringify([i, i]))).toEqual([]);
  expect(channelInstallations(JSON.stringify([{ ...i, bindings: [...i.bindings, ...i.bindings] }]))).toEqual([]);
  const raw = JSON.stringify(inbox);
  const callback = verifyChannel(i, raw, signed(raw));
  expect(callback).toMatchObject({ thread: inbox.event.thread_ts, attachments: true, direct: false });
  expect(JSON.stringify(callback)).not.toContain("NO_FETCH");
  expect(verifyChannel(i, `${raw} `, signed(raw))).toBeNull();
  expect(verifyChannel(i, raw, signed(raw, false, Date.now() - 301000))).toBeNull();
  expect(verifyChannel({ ...i, tenant: "T2" }, raw, signed(raw))).toBeNull();
  for (const event of [{ bot_id: "B2" }, { user: "B1" }, { channel: "other" }, { subtype: "message_changed" }]) {
    const raw = JSON.stringify({ ...inbox, event: { ...inbox.event, ...event } });
    expect(verifyChannel(i, raw, signed(raw))).toBeNull();
  }
  const teams = { ...i, provider: "teams" as const };
  const activity = {
    type: "message",
    id: "m1",
    timestamp: new Date().toISOString(),
    channelId: "msteams",
    conversation: { id: "C1", conversationType: "groupChat" },
    from: { id: "U1" },
    recipient: { id: "B1" },
    channelData: { tenant: { id: "T1" } },
    replyToId: "root",
    entities: [{ type: "mention", mentioned: { id: "B1" } }],
  };
  const teamsBody = JSON.stringify(activity);
  expect(verifyChannel(teams, teamsBody, new Headers({ authorization: "Bearer placeholder" }))).toBeNull();
  expect(verifyChannel(teams, teamsBody, signed(teamsBody, true))).toMatchObject({
    thread: "root",
    actor: "U1",
    direct: false,
  });
  for (const changes of [{ entities: [] }, { from: { id: "B1" } }, { channelData: { tenant: { id: "T2" } } }]) {
    const raw = JSON.stringify({ ...activity, ...changes });
    expect(verifyChannel(teams, raw, signed(raw, true))).toBeNull();
  }
});

test("meeting notes are owner-scoped, versioned, revocable, idempotent and private", async () => {
  const t = await createTestServer({ env: { ORBIT_PILOT_FEATURES: "meetings,ingest,team" } });
  try {
    const owner = browser(t);
    await signUp(owner, "host@example.com");
    const { orgId, agentId } = await seedOrg(owner);
    const member = await joinByInvitation(t, owner, orgId, "observer@example.com");
    const [host] = await t.db.select().from(schema.users).where(eq(schema.users.email, "host@example.com"));
    if (!host) throw new Error("missing host");
    const home = `/api/app/organizations/${orgId}/master/meetings`;
    expect((await browser(t)(home)).status).toBe(401);
    const post = async (json: unknown, status = 200, requester = owner) => {
      const response = await requester(home, { json });
      if (response.status !== status) throw new Error(`${String(response.status)} ${await response.text()}`);
      return (await response.json()) as { key: string; repeated: boolean };
    };
    const list = async (requester = owner) => {
      const response = await requester(home);
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      return (await response.json()) as {
        meetings: { key: string; version: number; state: string }[];
        inbox: { at: string }[];
      };
    };
    const input = {
      kind: "start",
      agentId,
      mode: "rehearsal",
      authorized: true,
      series: true,
      title: "Sample campaign",
      startsAt: "2026-01-01T12:00:00.000Z",
      link: "https://us02web.zoom.us/j/123456789?pwd=myprivatecode",
    };
    await post({ ...input, authorized: false }, 400);
    await post({ ...input, agentId: crypto.randomUUID() }, 403);
    await post({ ...input, grant: true }, 400);
    const a = await post(input);
    expect(await post({ ...input, link: "https://zoom.us/j/123456789" })).toEqual({ key: a.key, repeated: true });
    const entry = { kind: "change", command: "admit", version: 1, key: a.key };
    await post(entry, 404, member);
    const note = {
      summary: "Private project",
      decisions: "Budget accepted",
      actions: "Owner Alex, Friday",
      sourceHash: "3".repeat(64),
    };
    const save = { kind: "save", key: a.key, version: 1, note, authorized: true };
    await post(save, 409);
    await post(entry);
    await post({ ...entry, command: "leave" }, 409);
    await post({ ...save, version: 2, note: { ...note, summary: "token=1234567890" } }, 400);
    await post({ ...save, version: 2 });
    expect((await post({ ...save, version: 2 })).repeated).toBe(true);
    await post({ ...save, version: 2, note: { ...note, actions: "racing change" } }, 409);
    expect((await list()).meetings[0]?.version).toBe(3);
    expect((await list(member)).meetings).toEqual([]);
    await post({ ...entry, command: "remove", version: 3 });
    await post({ ...entry, version: 4 }, 409);
    await post({ ...save, version: 4 }, 409);
    await post({ ...entry, command: "erase", version: 4 });
    await post(input, 409);
    expect((await list()).meetings).toEqual([]);
    const second = await post({ ...input, mode: "import", startsAt: "2026-01-08T12:00:00.000Z" });
    await post({ ...save, key: second.key });
    const denied = await post({ ...input, startsAt: "2026-01-15T12:00:00.000Z" });
    await post({ ...entry, key: denied.key, command: "decline" });
    await post({ ...entry, key: denied.key, version: 2 }, 409);
    const installation = setup(orgId, agentId, host.id);
    const install2 = { ...installation, id: "lab2", tenant: "T2" };
    t.config.ORBIT_CHANNEL_INSTALLATIONS = JSON.stringify([installation, install2]);
    const intake = async (value: unknown, key = "lab", sign = true) => {
      const body = JSON.stringify(value);
      return t.app.request(`/api/orbit-channel/${key}`, { method: "POST", headers: sign ? signed(body) : {}, body });
    };
    expect((await intake(inbox, "lab", false)).status).toBe(403);
    expect((await intake(inbox)).status).toBe(204);
    expect((await intake(inbox)).status).toBe(204);
    expect(
      (await intake({ ...inbox, event_id: "Ev0", event: { ...inbox.event, ts: "1700000000.000001" } })).status,
    ).toBe(204);
    expect((await intake({ ...inbox, team_id: "T2" }, "lab2")).status).toBe(204);
    const receipts = (await list()).inbox;
    expect(receipts).toHaveLength(3);
    expect(receipts[0]?.at).toBe("2023-11-14T22:13:20.000Z");
    expect((await list(member)).inbox).toHaveLength(0);
    expect((await intake({ ...inbox, event: { type: "app_uninstalled" } })).status).toBe(204);
    expect((await intake({ ...inbox, event_id: "Ev3" })).status).toBe(204);
    expect((await list()).inbox).toHaveLength(1);
    t.config.ORBIT_CHANNEL_INSTALLATIONS = JSON.stringify([{ ...install2, conversations: [] }]);
    expect((await list()).inbox).toHaveLength(0);
    const bridge = { ...installation, provider: "teams" };
    t.config.ORBIT_CHANNEL_INSTALLATIONS = JSON.stringify([bridge]);
    const activity = JSON.stringify({
      type: "message",
      id: "reply1",
      channelId: "msteams",
      timestamp: new Date().toISOString(),
      recipient: { id: "B1" },
      from: { id: "U1" },
      text: "retained nowhere",
      conversation: { id: "personal", conversationType: "personal" },
      channelData: { tenant: { id: "T1" } },
      attachments: [{ url: "NO_FETCH" }],
    });
    const bridgeResponse = await t.app.request("/api/orbit-channel/lab", {
      method: "POST",
      headers: signed(activity, true),
      body: activity,
    });
    expect(bridgeResponse.status).toBe(204);
    expect((await list()).inbox[0]).toMatchObject({ provider: "teams", attachments: true, direct: true });
    t.config.ORBIT_CHANNEL_INSTALLATIONS = undefined;
    expect((await list()).inbox).toHaveLength(0);
    expect((await intake(inbox)).status).toBe(404);
    const team = home.replace("meetings", "team/") + agentId;
    const fields = {
      objective: "Public follow-up",
      content: "Review revised launch options",
      next: "Outline the new campaign",
      source: "Reviewed meeting brief",
      due: "",
      agreement: "",
      format: "text",
      notes: "",
      pending: "",
      restricted: [],
      variants: [],
    };
    const create = { op: "create", id: crypto.randomUUID(), fields };
    expect((await owner(team, { json: create })).status).toBe(200);
    expect((await owner(team, { json: create })).status).toBe(409);
    const board = await (await member(team)).text();
    expect(board).toContain(fields.content);
    for (const value of [note.summary, note.decisions, note.sourceHash, input.title])
      expect(board).not.toContain(value);
    const [guest] = await t.db.select().from(schema.users).where(eq(schema.users.email, "observer@example.com"));
    if (!guest) throw new Error("missing guest");
    await t.db
      .update(schema.organizationMembers)
      .set({ outsideOf: "Customer" })
      .where(eq(schema.organizationMembers.userId, guest.id));
    expect((await member(home)).status).toBe(403);
    await post(input, 403, member);
    const persisted = JSON.stringify(await t.db.select().from(schema.orbitRecords));
    for (const value of ["NO_FETCH", "myprivatecode", "https://", "Do not keep", "retained nowhere", secret])
      expect(persisted).not.toContain(value);
  } finally {
    await t.close();
  }
}, 90000);
