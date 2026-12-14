import { expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

test("work desk uses a real DM and run, with exactly one post after reconnect, private results and no raw tool data", async () => {
  const t = await createTestServer({
    env: { ORBIT_PILOT_FEATURES: "desk,team" },
    reply: () => ({ chunks: ["Entrega do Orbi"] }),
  });
  try {
    const owner = browser(t);
    await signUp(owner, "desk@example.com");
    const { orgId, agentId } = await seedOrg(owner);
    const other = await joinByInvitation(t, owner, orgId, "other@example.com");
    const path = "/api/app/organizations/" + orgId + "/master/team/" + agentId + "/desk";
    expect((await browser(t)(path)).status).toBe(401);
    expect(await (await owner(path)).json()).toEqual({ messages: [], run: null });
    const json = { requestId: crypto.randomUUID(), body: "Prepare o documento de teste" };
    expect((await owner(path, { json: { ...json, confirm: true } })).status).toBe(400);
    const first = await owner(path, { json });
    expect(first.status).toBe(201);
    const posted = (await first.json()) as { id: string };
    expect(await (await owner(path, { json })).json()).toMatchObject({ id: posted.id });
    expect((await owner(path, { json: { ...json, body: "Different" } })).status).toBe(409);
    await t.drain();
    const view = await owner(path);
    expect(view.headers.get("cache-control")).toContain("no-store");
    const content = (await view.json()) as {
      messages: { body: string }[];
      run: { status: string; trigger: string; steps: { kind: string }[] };
    };
    expect(content.messages.map((m) => m.body)).toEqual([json.body, "Entrega do Orbi"]);
    expect(content.run.status).toBe("done");
    expect(content.run.trigger).toBe(posted.id);
    expect(content.run.steps.length).toBeGreaterThan(0);
    for (const step of content.run.steps) expect(Object.keys(step).sort()).toEqual(["at", "kind", "seq"]);
    expect(
      (await t.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.triggerMessageId, posted.id))).length,
    ).toBe(1);
    const read = await other(path);
    expect(await read.text()).not.toContain("Entrega do Orbi");
    t.config.ORBIT_PILOT_WORKSPACES = [];
    expect((await owner(path)).status).toBe(404);
    expect((await owner(path, { json })).status).toBe(404);
  } finally {
    await t.close();
  }
}, 90000);
test("desk is separately opt-in and hidden for private installs", async () => {
  for (const env of [
    { ORBIT_PILOT_FEATURES: "team" },
    { ORBIT_PILOT_FEATURES: "desk,team", ORBIT_LOCAL_PROFILE: "private" },
  ] as Record<string, string>[]) {
    const t = await createTestServer({ env });
    try {
      const user = browser(t);
      await signUp(user, "off@example.com");
      const { orgId, agentId } = await seedOrg(user);
      expect((await user("/api/app/organizations/" + orgId + "/master/team/" + agentId + "/desk")).status).toBe(404);
      expect(await (await user("/api/app/auth-config")).text()).not.toContain('"desk"');
    } finally {
      await t.close();
    }
  }
}, 90000);
