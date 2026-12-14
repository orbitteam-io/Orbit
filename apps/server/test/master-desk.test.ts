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

test("parallel work is pinned to each trigger, isolates briefs, deduplicates retries and respects workspace access", async () => {
  const t = await createTestServer({
    env: { ORBIT_PILOT_FEATURES: "desk,team" },
    reply: () => ({ chunks: ["Reviewed deliverable"] }),
  });
  try {
    const owner = browser(t);
    await signUp(owner, "rounds@example.com");
    const { orgId, agentId, credentialId } = await seedOrg(owner);
    const root = "/api/app/organizations/" + orgId;
    const newAgent = await owner(root + "/agents", {
      json: { name: "Atlas", handle: "atlas", model: "claude-sonnet-5-5", credentialId, monthlyBudgetUsd: 50 },
    });
    expect(newAgent.ok).toBe(true);
    const second = ((await newAgent.json()) as { id: string }).id;
    const other = await joinByInvitation(t, owner, orgId, "viewer@example.com");
    const path = root + "/master/rounds";
    const json = {
      id: crypto.randomUUID(),
      tasks: [
        { agentId, text: "Create the outline" },
        { agentId: second, text: "Review the timeline" },
      ],
    };
    const get = path + "?id=" + json.id;
    expect((await browser(t)(path)).status).toBe(401);
    expect((await owner(path, { json: { ...json, tasks: [json.tasks[0], json.tasks[0]] } })).status).toBe(400);
    expect(
      (
        await owner(path, {
          json: { ...json, tasks: [json.tasks[0], { agentId: crypto.randomUUID(), text: "Unknown" }] },
        })
      ).status,
    ).toBe(404);
    expect((await owner(get)).status).toBe(404);
    const sent = await owner(path, { json });
    expect(await sent.json()).toEqual({ id: json.id, complete: true });
    expect((await owner(path, { json })).status).toBe(201);
    expect((await owner(path, { json: { ...json, tasks: json.tasks.slice().reverse() } })).status).toBe(409);
    await t.drain();
    const detail = await owner(get);
    const data = (await detail.json()) as {
      tasks: { agentId: string; status: string; text: string; body: string; steps: unknown[] }[];
    };
    expect(data.tasks.map((x) => x.text)).toEqual(json.tasks.map((x) => x.text));
    expect(data.tasks.map((x) => x.status)).toEqual(["done", "done"]);
    expect(data.tasks.map((x) => x.body)).toEqual(["Reviewed deliverable", "Reviewed deliverable"]);
    expect(data.tasks.every((x) => x.steps.length > 0)).toBe(true);
    expect((await t.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.orgId, orgId))).length).toBe(2);
    expect(await (await other(path)).json()).toEqual({ history: [] });
    expect((await other(get)).status).toBe(404);
    const single = root + "/master/team/" + agentId + "/desk";
    expect(await (await owner(single)).text()).not.toContain("Review the timeline");
    await owner(single, { json: { requestId: crypto.randomUUID(), body: "Unrelated thread" } });
    await t.drain();
    expect(await (await owner(get)).json()).toEqual(data);
    expect(JSON.stringify(data)).not.toContain('"usage"');
    t.config.ORBIT_PILOT_FEATURES = ["desk", "team", "reports"];
    const costed = (await (await owner(get)).json()) as { tasks: { usage?: { calls: number } }[] };
    expect(costed.tasks[0]?.usage?.calls).toBeGreaterThan(0);
    const next = { ...json, id: crypto.randomUUID() };
    expect((await owner(path, { json: next })).status).toBe(201);
    const queue = path + "?id=" + next.id;
    const waiting = (await (await owner(queue)).json()) as { tasks: { runId: string; status: string }[] };
    const runId = waiting.tasks[0]?.runId;
    expect(runId).toBeTruthy();
    const stop = { op: "stop", id: next.id, agentId, runId };
    expect((await other(path, { json: stop })).status).toBe(404);
    expect((await owner(path, { json: { ...stop, id: json.id } })).status).toBe(404);
    expect((await owner(path, { json: { ...stop, agentId: second } })).status).toBe(404);
    expect((await owner(path, { json: stop })).status).toBe(200);
    await t.drain();
    const done = (await (await owner(queue)).json()) as { tasks: { status: string }[] };
    expect(done.tasks.map((x) => x.status)).toEqual(["canceled", "done"]);
    t.config.ORBIT_PILOT_WORKSPACES = [];
    expect((await owner(path)).status).toBe(404);
  } finally {
    await t.close();
  }
}, 90000);
