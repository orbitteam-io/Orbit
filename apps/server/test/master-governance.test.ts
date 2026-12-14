import { expect, test } from "bun:test";
import { testConfig } from "@cyryx-orbit/config";
import { schema } from "@cyryx-orbit/db";
import { pilotWorkspace } from "../src/routes/app/master-flags";
import { usageLog } from "../src/routes/app/master-governance";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";
import { seedExistingModel } from "./pilot-existing-model";

test("a rollout list limits every pilot route, process link and destination without exposing other enrolled workspaces", async () => {
  const org = crypto.randomUUID();
  expect(pilotWorkspace(testConfig(), org)).toBe(true);
  expect(pilotWorkspace(testConfig({ ORBIT_PILOT_WORKSPACES: org.toUpperCase() }), org)).toBe(true);
  expect(pilotWorkspace(testConfig({ ORBIT_PILOT_WORKSPACES: "" }), org)).toBe(false);
  expect(() => testConfig({ ORBIT_PILOT_WORKSPACES: org + ",invalid" })).toThrow();
  const t = await createTestServer({
    env: {
      ORBIT_PILOT_FEATURES: "lens,team,growth,reports,commerce,governance,meetings,dining",
      ORBIT_PILOT_WORKSPACES: org,
    },
  });
  try {
    const a = browser(t);
    await signUp(a, "rollout@example.com");
    const { orgId, agentId } = await seedOrg(a);
    const b = await joinByInvitation(t, a, orgId, "receiver@example.com");
    const { orgId: target } = await seedOrg(b);
    const root = "/api/app/organizations/" + orgId + "/";
    for (const path of [
      "lens",
      "master/meetings",
      "master/team",
      "master/team/" + agentId,
      "master/dining/bookings",
      "master/reports",
      "master/growth",
      "master/commerce",
      "master/governance",
    ]) {
      expect((await a(root + path)).status).toBe(404);
    }
    const list = await a("/api/app/me");
    const me = (await list.json()) as { organizations: { id: string; pilotAllowed?: boolean }[] };
    expect(me.organizations.find((i) => i.id === orgId)?.pilotAllowed).toBe(false);
    expect(JSON.stringify(me)).not.toContain(org);
    expect(await (await a("/api/app/auth-config")).text()).not.toContain(org);
    const copy = root + "agents/" + agentId + "/copy-link";
    const payload = {
      name: "Author",
      role: "Reviewer",
      instructions: "Review the brief",
      reviewed: true,
      process: { version: 1, skill: "Identify the due date", example: "Due Tuesday", routine: "Prepare a report" },
    };
    expect((await a(copy, { json: payload })).status).toBe(404);
    t.config.ORBIT_PILOT_WORKSPACES = [orgId];
    expect((await a(root + "master/team")).status).toBe(200);
    const link = await a(copy, { json: payload });
    expect(link.status).toBe(200);
    const token = new URL(((await link.json()) as { url: string }).url).hash.slice(1);
    const preview = () => b("/api/app/orbi-copy/preview", { json: { token } });
    const snap = await preview();
    expect(snap.status).toBe(200);
    const ref = ((await snap.json()) as { ref: string }).ref;
    const install = () =>
      b("/api/app/organizations/" + target + "/orbi-copy/install", {
        json: { source: { ref, token }, decision: { type: "preview" } },
      });
    expect((await install()).status).toBe(404);
    t.config.ORBIT_PILOT_WORKSPACES = [orgId, target];
    expect((await install()).status).toBe(200);
    t.config.ORBIT_PILOT_WORKSPACES = [target];
    expect((await preview()).status).toBe(404);
    expect((await install()).status).toBe(404);
  } finally {
    await t.close();
  }
}, 90000);

test("an administrator can withdraw a revision only in its workspace, and restoring never reactivates approval", async () => {
  const t = await createTestServer({
    env: { ORBIT_PILOT_FEATURES: "governance,growth", ORBIT_TASK_BUDGET_CENTS: "80" },
  });
  try {
    const owner = browser(t);
    await signUp(owner, "admin@controls.example");
    const { orgId } = await seedOrg(owner);
    const member = await joinByInvitation(t, owner, orgId, "observer@controls.example");
    const { orgId: other } = await seedOrg(member);
    const base = "/api/app/organizations/" + orgId + "/";
    const gov = base + "master/governance";
    const source = { template: "proposal-v1" };
    const op = (decision: unknown) => owner(base + "orbi-copy/install", { json: { source, decision } });
    const catalogue = async () =>
      ((await (await owner(base + "master/growth")).json()) as { templates: { ref: string }[] }).templates.map(
        (t) => t.ref,
      );
    const decision = { op: "withdraw", ref: source.template, version: 0, reviewed: true };
    expect((await browser(t)(gov)).status).toBe(401);
    expect((await member(gov)).status).toBe(403);
    expect((await member(gov, { json: decision })).status).toBe(403);
    expect((await owner(gov, { json: { ...decision, reviewed: false } })).status).toBe(400);
    expect(
      (await member(base + "master/growth", { json: { template: source.template, reason: "accuracy" } })).status,
    ).toBe(200);
    const status = await owner(gov);
    expect(status.status).toBe(200);
    expect(status.headers.get("cache-control")).toContain("no-store");
    const view = (await status.json()) as { templates: { reports: number }[]; taskLimitCents: number };
    expect(view.templates[0]?.reports).toBe(1);
    expect(view.taskLimitCents).toBe(80);
    const { proof } = (await (await op({ type: "preview" })).json()) as { proof: string };
    const install = () => op({ type: "install", reviewed: true, proof });
    const race = await Promise.all([owner(gov, { json: decision }), owner(gov, { json: decision })]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await catalogue()).not.toContain(source.template);
    expect((await install()).status).toBe(404);
    expect(await (await member(base.replace(orgId, other) + "master/growth")).text()).toContain(source.template);
    expect((await owner(gov, { json: { ...decision, op: "restore", version: 1 } })).status).toBe(200);
    expect(await catalogue()).toContain(source.template);
    expect((await install()).status).toBe(400);
    const fresh = (await (await op({ type: "preview" })).json()) as { proof: string };
    expect((await op({ type: "install", proof: fresh.proof, reviewed: true })).status).toBe(200);
    expect((await owner(gov, { json: { ...decision, version: 2 } })).status).toBe(200);
    expect(await t.db.select().from(schema.importItems)).toHaveLength(3);
    await t.db.insert(schema.auditLog).values({
      orgId,
      actorType: "person",
      actorId: "PRIVATE_VALUE",
      targetType: "PRIVATE_VALUE",
      action: "PRIVATE_VALUE",
      details: { note: "PRIVATE_VALUE" },
    });
    const exportLogs = { op: "export", format: "otlp-json", reviewed: true };
    expect((await member(gov, { json: exportLogs })).status).toBe(403);
    const logs = await owner(gov, { json: exportLogs });
    expect(logs.status).toBe(200);
    const body = await logs.text();
    expect(body).toContain("catalogue.withdraw");
    expect(body).toContain("agent.template_reported");
    for (const value of ["PRIVATE_VALUE", orgId, "observer@", source.template, proof])
      expect(body).not.toContain(value);
  } finally {
    await t.close();
  }
}, 90000);

test("blocking model egress covers text, routing, images, embeddings and provider key checks", async () => {
  const t = await createTestServer({
    env: { ORBIT_MODEL_PROVIDERS: "none", ORBIT_PILOT_FEATURES: "governance" },
    embeddings: true,
  });
  try {
    const owner = browser(t);
    await signUp(owner, "provider@controls.example");
    const { orgId, agentId, credentialId } = await seedExistingModel(t, owner);
    const g = t.engine.context.gateway,
      model = "claude-sonnet-5-5";
    expect(await g.hasModelCredential({ orgId, credentialId, model })).toBe(false);
    expect(g.hasEmbeddings()).toBe(false);
    expect(await g.embed({ orgId, texts: ["PRIVATE_VALUE"], inputType: "query" })).toBeNull();
    expect(await g.availableImageModels(orgId)).toEqual([]);
    const common = {
      orgId,
      agentId,
      system: "PRIVATE_VALUE",
      messages: [{ role: "user" as const, content: "PRIVATE_VALUE" }],
      maxTokens: 80,
    };
    await expect(g.stream({ ...common, onDelta: () => {} })).rejects.toThrow("blocked by operator policy");
    await expect(g.complete({ ...common, kind: "router", model })).rejects.toThrow("blocked by operator policy");
    await expect(
      g.generateImages({
        orgId,
        agentId,
        personId: null,
        request: { model: "gemini-nano-banana-2.1", prompt: "PRIVATE_VALUE", count: 1, aspect: "1:1" },
      }),
    ).rejects.toThrow("blocked by operator policy");
    expect(t.provider.calls).toHaveLength(0);
    expect(t.provider.imageCalls).toHaveLength(0);
    const body = await (await owner("/api/app/organizations/" + orgId + "/master/governance")).text();
    expect(body).toContain("gateway.provider_denied");
    expect(body).not.toContain("PRIVATE_VALUE");
  } finally {
    await t.close();
  }
}, 90000);

test("the aggregate log only exports known event codes and positive integer counts", () => {
  const logs = usageLog(
    [
      { action: "team.claim", count: 2 },
      { action: "anything.private", count: 10 },
      { action: "team.create", count: 0 },
    ],
    new Date(1000),
  );
  expect(logs.resourceLogs[0]?.scopeLogs[0]?.logRecords).toEqual([
    {
      timeUnixNano: "1000000000",
      severityNumber: 9,
      body: { stringValue: "team.claim" },
      attributes: [
        { key: "orbit.window.days", value: { intValue: "7" } },
        { key: "orbit.event.count", value: { intValue: "2" } },
      ],
    },
  ]);
});
