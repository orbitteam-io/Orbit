import { expect, test } from "bun:test";
import { channelTopic, type RealtimeEvent, userTopic } from "@cyryx-orbit/adapters";
import { eq, schema } from "@cyryx-orbit/db";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

test("conversation calls scope signaling to members and require separate paid recap consent", async () => {
  const t = await createTestServer({
    env: {
      ALLOW_SIGNUP: "true",
      CALL_ICE_URLS: "turn:relay.example.org:3478",
      CALL_TURN_SECRET: "long-secret-for-an-isolated-test",
    },
    reply: () => ({ chunks: [JSON.stringify({ summary: "Build ships Friday", tasks: ["Check the build"] })] }),
  });
  try {
    const owner = browser(t);
    await signUp(owner, "host@example.com");
    const { orgId, channelId, agentId } = await seedOrg(owner);
    const guest = await joinByInvitation(t, owner, orgId, "guest@example.com");
    const stranger = browser(t);
    await signUp(stranger, "outside@example.com");
    const path = `/api/app/organizations/${orgId}/channels/${channelId}/call`;
    const [member] = await t.db.select().from(schema.users).where(eq(schema.users.email, "guest@example.com"));
    if (!member) throw Error();
    const updates: RealtimeEvent[] = [];
    const packets: RealtimeEvent[] = [];
    t.adapters.pubsub.subscribe(channelTopic(channelId), (e) => updates.push(e));
    t.adapters.pubsub.subscribe(userTopic(orgId, member.id), (e) => packets.push(e));
    const presence = { action: "presence", device: crypto.randomUUID(), mic: true, camera: false, state: "join" };
    expect((await stranger(path, { json: presence })).ok).toBe(false);
    expect((await owner(path, { json: { ...presence, userId: member.id } })).status).toBe(400);
    const joined = await owner(path, { json: presence });
    expect(joined.status).toBe(200);
    const ice = (await joined.json()) as { iceServers: { credential: string }[] };
    expect(ice.iceServers[0]?.credential).toBeTruthy();
    expect(JSON.stringify(ice)).not.toContain("long-secret");
    expect(updates.at(-1)?.type).toBe("call.presence");
    expect(updates.at(-1)).toMatchObject({ orbis: [] });
    const [host] = await t.db.select().from(schema.users).where(eq(schema.users.email, "host@example.com"));
    if (!host) throw new Error("Missing call host");
    const id = crypto.randomUUID();
    await t.db
      .insert(schema.orbiCalls)
      .values({ id, orgId, channelId, userId: host.id, participants: [{ agentId, name: "Alya" }] });
    const shared = { ...presence, orbiCallId: id, speakerId: agentId };
    expect((await guest(path, { json: shared })).status).toBe(403);
    expect((await owner(path, { json: shared })).status).toBe(200);
    expect(updates.at(-1)).toMatchObject({ orbis: [{ agentId, name: "Alya" }], speakerId: agentId });
    expect(JSON.stringify(updates.at(-1))).not.toContain(id);
    await t.db.update(schema.orbiCalls).set({ endedAt: new Date() }).where(eq(schema.orbiCalls.id, id));
    expect((await owner(path, { json: shared })).status).toBe(403);
    const payload = "v=0\r\n" + "A".repeat(12000);
    const signal = {
      action: "signal",
      target: crypto.randomUUID(),
      recipient: member.id,
      kind: "offer",
      device: presence.device,
      payload,
    };
    expect((await owner(path, { json: signal })).status).toBe(200);
    expect(packets.length).toBeGreaterThan(1);
    expect(Buffer.from(packets.map((p) => p.data).join(""), "base64").toString()).toBe(payload);
    const ownPackets: RealtimeEvent[] = [];
    t.adapters.pubsub.subscribe(userTopic(orgId, host.id), (e) => ownPackets.push(e));
    const beforeSelf = packets.length;
    expect((await owner(path, { json: { ...signal, recipient: host.id } })).status).toBe(200);
    expect(ownPackets[0]).toMatchObject({
      type: "call.signal",
      userId: host.id,
      device: presence.device,
      target: signal.target,
    });
    expect(packets).toHaveLength(beforeSelf);
    expect(updates.some((e) => e.type === "call.signal")).toBe(false);
    expect((await guest(path, { json: presence })).ok).toBe(true);
    const recap = { agentId, language: "en", text: "Ship Friday", allowApi: false };
    const before = t.provider.calls.length;
    expect((await owner(path + "/recap", { json: recap })).ok).toBe(false);
    expect(t.provider.calls.length).toBe(before);
    expect((await owner(path + "/recap", { json: { ...recap, allowApi: true } })).status).toBe(200);
    expect(t.provider.calls.length).toBe(before + 1);
    await t.db.delete(schema.channelMembers).where(eq(schema.channelMembers.userId, member.id));
    expect((await guest(path, { json: presence })).ok).toBe(false);
    expect((await owner(path, { json: signal })).ok).toBe(false);
  } finally {
    await t.close();
  }
}, 180000);
