import { expect, test } from "bun:test";
import { and, eq, schema } from "@cyryx-orbit/db";
import { recordLiveTurn } from "../src/routes/app/lens-calls";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

test("Spoken call records are private, scoped and replay safe across hangup, expiry and deletion", async () => {
  const server = await createTestServer({
    env: { ORBIT_PILOT_FEATURES: "lens", ALLOW_SIGNUP: "true" },
    reply: () => ({ chunks: ["Spoken answer."] }),
  });
  try {
    const owner = browser(server);
    await signUp(owner, "caller@pilot.example");
    const { orgId, channelId, agentId, credentialId } = await seedOrg(owner);
    const peer = await joinByInvitation(server, owner, orgId, "guest@pilot.example");
    const root = "/api/app/organizations/" + orgId;
    const other = await owner(root + "/agents", {
      json: { name: "Second", handle: "second", model: "claude-sonnet-5-5", credentialId },
    });
    expect(other.status).toBe(201);
    const path = root + "/lens";
    const { agents } = (await (await owner(path)).json()) as {
      agents: { target: string; agentId: string; name: string }[];
    };
    const target = agents.find((a) => a.agentId === agentId)!.target;
    const extra = agents.find((a) => a.name === "Second")!.target;
    const id = crypto.randomUUID();
    const post = (op: string, fields = {}, person = owner) =>
      person(path + "/calls", { json: { op, channelId, ...(op === "list" ? {} : { id }), ...fields } });
    const start = { targets: [target, extra], allowApi: true };
    const input = {
      target,
      question: "A spoken question",
      history: [],
      participants: ["Deimos", "Second"],
      language: "en",
      allowApi: true,
      callId: id,
      turnId: crypto.randomUUID(),
    };
    const ask = (fields = {}) => owner(path + "/live", { json: { ...input, ...fields } });
    expect((await post("start", start, browser(server))).status).toBe(401);
    expect((await post("start", { ...start, allowApi: false })).status).toBe(403);
    expect((await post("start", { ...start, targets: [target, target] })).status).toBe(400);
    expect((await post("start", { ...start, targets: ["0".repeat(64)] })).status).toBe(409);
    expect((await post("start", start)).status).toBe(200);
    expect((await post("pulse")).status).toBe(200);
    expect(await (await post("list")).json()).toEqual({ calls: [], next: null });
    expect((await post("read")).status).toBe(404);
    expect((await post("pulse", {}, peer)).status).toBe(404);
    expect((await post("end", {}, peer)).status).toBe(200);
    expect((await ask({ answer: "forged" })).status).toBe(400);
    expect((await ask({ turnId: undefined })).status).toBe(400);
    expect((await ask({ callId: crypto.randomUUID() })).status).toBe(404);
    const before = server.provider.calls.length;
    const attempts = await Promise.all([ask(), ask()]);
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(server.provider.calls).toHaveLength(before + 1);
    expect((await ask({ target: extra, question: "different" })).status).toBe(409);
    expect((await ask({ target: extra })).status).toBe(200);
    expect((await ask({ callId: undefined, turnId: undefined, question: "Typed turn" })).status).toBe(200);
    const [call] = await server.db.select().from(schema.orbiCalls).where(eq(schema.orbiCalls.id, id));
    if (!call) throw new Error("Missing call");
    const delayed = { ...input, turnId: crypto.randomUUID() };
    await recordLiveTurn(server.db, orgId, call.userId, delayed, async (claim) => {
      await claim!(agentId);
      expect((await post("end")).status).toBe(200);
      const detail = await (await post("read")).text();
      expect(detail).toContain("interrupted");
      return { answer: "Late final answer." };
    });
    expect((await post("end")).status).toBe(200);
    expect((await ask({ turnId: crypto.randomUUID() })).status).toBe(404);
    expect((await post("read", {}, peer)).status).toBe(404);
    expect(await (await post("list", {}, peer)).json()).toEqual({ calls: [], next: null });
    const data = (await (await post("read")).json()) as { turns: { status: string; answer: string }[] };
    expect(data).toMatchObject({ call: { id, turnCount: 2 } });
    expect(data.turns.map((t) => t.answer)).toEqual(["Spoken answer.", "Spoken answer.", "Late final answer."]);
    expect(data.turns.every((t) => t.status === "answered")).toBe(true);
    expect(JSON.stringify(data)).not.toContain(target);
    expect(JSON.stringify(data)).not.toContain("Typed turn");
    expect((await post("delete", {}, peer)).status).toBe(200);
    expect((await post("read")).status).toBe(200);
    expect((await post("delete")).status).toBe(200);
    expect((await post("delete")).status).toBe(200);
    expect(await server.db.select().from(schema.orbiCallTurns)).toHaveLength(0);
    const abandoned = crypto.randomUUID();
    expect((await post("start", { ...start, id: abandoned })).status).toBe(200);
    const [pending] = await server.db.select().from(schema.orbiCalls).where(eq(schema.orbiCalls.id, abandoned));
    expect(pending?.lastActiveAt).toEqual(pending?.startedAt);
    const old = new Date(Date.now() - 150000);
    await server.db
      .update(schema.orbiCalls)
      .set({ startedAt: old, lastActiveAt: old })
      .where(eq(schema.orbiCalls.id, abandoned));
    expect((await post("read", { id: abandoned })).status).toBe(404);
    expect(await server.db.select().from(schema.orbiCalls).where(eq(schema.orbiCalls.id, abandoned))).toHaveLength(0);
    const idle = crypto.randomUUID();
    expect((await post("start", { ...start, id: idle, targets: [target] })).status).toBe(200);
    expect((await ask({ callId: idle, target: extra })).status).toBe(404);
    await server.db
      .update(schema.orbiCalls)
      .set({ startedAt: old, lastActiveAt: new Date(Date.now() - 125000) })
      .where(eq(schema.orbiCalls.id, idle));
    expect((await post("pulse", { id: idle })).status).toBe(404);
    expect((await ask({ callId: idle })).status).toBe(404);
    expect(await (await post("list")).json()).toMatchObject({ calls: [{ id: idle, turnCount: 0 }] });
    const date = new Date(Date.now() - 300000);
    await server.db.insert(schema.orbiCalls).values(
      Array.from({ length: 20 }, () => ({
        id: crypto.randomUUID(),
        orgId,
        channelId,
        userId: call.userId,
        participants: call.participants,
        startedAt: date,
        endedAt: date,
      })),
    );
    const page = (await (await post("list")).json()) as { calls: { id: string }[]; next: string };
    expect(page.calls).toHaveLength(20);
    const next = (await (await post("list", { before: page.next })).json()) as typeof page;
    expect(next.calls).toHaveLength(1);
    expect(new Set([...page.calls, ...next.calls].map((c) => c.id)).size).toBe(21);
    expect((await post("list", { before: "bad" })).status).toBe(400);
    await server.db
      .delete(schema.channelMembers)
      .where(and(eq(schema.channelMembers.channelId, channelId), eq(schema.channelMembers.userId, call.userId)));
    expect((await post("list")).status).toBe(403);
  } finally {
    await server.close();
  }
}, 90000);

test("Open calls lose invalid agent or channel references without erasing completed calls", async () => {
  const server = await createTestServer({ env: { ORBIT_PILOT_FEATURES: "lens" } });
  try {
    const owner = browser(server);
    await signUp(owner, "archived@pilot.example");
    const { orgId, channelId, agentId } = await seedOrg(owner);
    const path = "/api/app/organizations/" + orgId + "/lens";
    const options = (await (await owner(path)).json()) as { agents: { agentId: string; target: string }[] };
    const target = options.agents.find((a) => a.agentId === agentId)!.target;
    const post = (op: string, id?: string) =>
      owner(path + "/calls", {
        json: { op, channelId, id, ...(op === "start" ? { targets: [target], allowApi: true } : {}) },
      });
    const start = async () => {
      const id = crypto.randomUUID();
      expect((await post("start", id)).status).toBe(200);
      return id;
    };
    const { agents, channels, orbiCalls } = schema;
    const saved = await start();
    expect((await post("end", saved)).status).toBe(200);
    const pulse = await start(),
      end = await start(),
      idle = await start();
    await server.db
      .update(orbiCalls)
      .set({ lastActiveAt: new Date(Date.now() - 180000) })
      .where(eq(orbiCalls.id, idle));
    await server.db.update(agents).set({ archivedAt: new Date() }).where(eq(agents.id, agentId));
    expect((await post("pulse", pulse)).status).toBe(404);
    expect((await post("end", end)).status).toBe(200);
    expect((await post("start", crypto.randomUUID())).status).toBe(409);
    expect(await (await post("list")).json()).toMatchObject({ calls: [{ id: saved }] });
    const remaining = () => server.db.select({ id: orbiCalls.id }).from(orbiCalls).where(eq(orbiCalls.orgId, orgId));
    expect(await remaining()).toEqual([{ id: saved }]);
    await server.db.update(agents).set({ archivedAt: null }).where(eq(agents.id, agentId));
    const deleted = await start(),
      closed = await start();
    await server.db.update(agents).set({ deletedAt: new Date() }).where(eq(agents.id, agentId));
    expect((await post("end", deleted)).status).toBe(200);
    await server.db.update(agents).set({ deletedAt: null }).where(eq(agents.id, agentId));
    await server.db.update(channels).set({ archivedAt: new Date() }).where(eq(channels.id, channelId));
    expect((await post("end", closed)).status).toBe(404);
    expect((await post("start", crypto.randomUUID())).status).toBe(404);
    expect(await remaining()).toEqual([{ id: saved }]);
  } finally {
    await server.close();
  }
}, 90000);
