import { expect, test } from "bun:test";
import { testConfig } from "@cyryx-orbit/config";
import { schema } from "@cyryx-orbit/db";
import { enabledSurfaces } from "../src/routes/app/master-flags";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

const endpoints = ["lens", "master/team", "master/dining/bookings", "master/meetings", "master/reports"];
test("no default access and no extra feature from an unknown setting", async () => {
  expect(enabledSurfaces(testConfig())).toEqual([]);
  expect(enabledSurfaces(testConfig({ ORBIT_PILOT_FEATURES: "send,ingest,dining-write" }))).toEqual([]);
  expect(() => testConfig({ ORBIT_PILOT_FEATURES: "all" })).toThrow();
  const server = await createTestServer({});
  try {
    const anon = browser(server);
    expect(await (await anon("/api/app/auth-config")).json()).not.toHaveProperty("pilotSurfaces");
    const owner = browser(server);
    await signUp(owner, "pilot-off@example.com");
    const { orgId } = await seedOrg(owner);
    for (const path of endpoints) expect((await owner(`/api/app/organizations/${orgId}/${path}`)).status).toBe(404);
  } finally {
    await server.close();
  }
}, 90000);

test("the integrated pilot keeps workspace boundaries and private reports and distinguishes unknown from zero", async () => {
  const server = await createTestServer({
    env: {
      ALLOW_SIGNUP: "true",
      ORBIT_PILOT_FEATURES: "lens,dining,meetings,team,growth,reports,send",
      ORBIT_CHANNEL_INSTALLATIONS: "secret_never_returned",
    },
  });
  try {
    const owner = browser(server),
      other = browser(server),
      anon = browser(server);
    await signUp(owner, "admin@pilot.example");
    const { orgId, agentId, channelId } = await seedOrg(owner);
    const member = await joinByInvitation(server, owner, orgId, "peer@pilot.example");
    await signUp(other, "separate@pilot.example");
    const second = await seedOrg(other);
    const root = (id: string) => `/api/app/organizations/${id}/`;
    const base = root(orgId);
    const config = (await (await anon("/api/app/auth-config")).json()) as { pilotSurfaces: string[] };
    expect(config.pilotSurfaces).toEqual(["lens", "dining", "team", "meetings", "growth", "reports"]);
    expect(JSON.stringify(config)).not.toContain("secret_never_returned");
    for (const path of endpoints) {
      expect((await anon(base + path)).status).toBe(401);
      expect([403, 404]).toContain((await other(base + path)).status);
      const res = await owner(base + path);
      expect(res.status).toBe(200);
      if (path === "master/dining/bookings") expect(await res.json()).toMatchObject({ writes: false });
    }
    const url = base + "master/reports";
    expect((await member(url)).status).toBe(403);
    expect((await owner(url + "?days=333")).status).toBe(400);
    const now = new Date();
    const insert = async () => {
      const triggerMessageId = crypto.randomUUID();
      const [run] = await server.db
        .insert(schema.agentRuns)
        .values({
          orgId,
          agentId,
          channelId,
          triggerMessageId,
          threadRootId: triggerMessageId,
          trigger: "mention",
          hop: 1,
          status: "done",
          createdAt: new Date(now.getTime() - 7000),
          transcript: { secret: "PRIVATE_PROMPT" },
          finishedAt: now,
        })
        .returning();
      if (!run) throw new Error("Missing run");
      return run.id;
    };
    const api = await insert(),
      plan = await insert(),
      unbilled = await insert();
    const sample = {
      orgId,
      agentId,
      provider: "fixture",
      model: "fixture",
      requestedModel: "fixture",
      inputTokens: 1,
      outputTokens: 1,
    };
    await server.db.insert(schema.usageRecords).values([
      { ...sample, runId: api, costNanoUsd: 100_000_000 },
      { ...sample, runId: api, costNanoUsd: 0, partial: true },
      { ...sample, runId: plan, costNanoUsd: 0, billedTo: "plan" },
    ]);
    const res = await owner(url + "?days=7&agentId=" + agentId);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    const data = (await res.json()) as { runs: { id: string }[] };
    expect(JSON.stringify(data)).not.toContain("PRIVATE_PROMPT");
    expect(data.runs.find((x) => x.id === api)).toMatchObject({
      recordedUsd: 0.1,
      calls: 2,
      elapsedMs: 7000,
      partial: true,
    });
    expect(data.runs.find((x) => x.id === plan)).toMatchObject({ recordedUsd: null, unpriced: true });
    expect(data.runs.find((x) => x.id === unbilled)).toMatchObject({ recordedUsd: null, calls: 0 });
    expect(await (await other(root(second.orgId) + "master/reports?agentId=" + agentId)).json()).toMatchObject({
      runs: [],
    });
    expect((await anon("/api/orbit-channel/missing", { json: {} })).status).toBe(404);
  } finally {
    await server.close();
  }
}, 90000);

test("private profile blocks model metadata, requests and signed channel ingress", async () => {
  const server = await createTestServer({
    env: { ORBIT_LOCAL_PROFILE: "private", ORBIT_PILOT_FEATURES: "lens,meetings,ingest" },
  });
  try {
    const owner = browser(server);
    await signUp(owner, "local@pilot.example");
    const { orgId } = await seedOrg(owner);
    const url = "/api/app/organizations/" + orgId + "/lens";
    const before = server.provider.calls.length;
    expect((await owner(url)).status).toBe(403);
    expect((await owner(url, { json: { question: "No model may see this." } })).status).toBe(403);
    expect(server.provider.calls).toHaveLength(before);
    expect((await owner("/api/orbit-channel/blocked", { json: {} })).status).toBe(404);
  } finally {
    await server.close();
  }
}, 90000);
