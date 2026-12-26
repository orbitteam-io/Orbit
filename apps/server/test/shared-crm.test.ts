import { test, expect } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

test("workspace CRM synchronizes a shared record only for administrators and audits each revision once", async () => {
  const t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  try {
    const owner = browser(t);
    await signUp(owner, "crm-owner@example.test");
    const { orgId, agentId, credentialId } = await seedOrg(owner);
    const path = "/api/app/organizations/" + orgId + "/crm";
    const admin = await joinByInvitation(t, owner, orgId, "crm-admin@example.test", { role: "admin" });
    const member = await joinByInvitation(t, owner, orgId, "crm-member@example.test");
    const other = await seedOrg(member);
    const agent = (await (
      await owner("/api/app/organizations/" + orgId + "/agents", {
        json: { name: "Atlas", handle: "atlas", model: "claude-sonnet-5-5", credentialId, monthlyBudgetUsd: 50 },
      })
    ).json()) as { id: string };
    const input = {
      id: crypto.randomUUID(),
      version: 0,
      name: "Example QA",
      status: "lead",
      tags: ["Demo", "Trial"],
      plan: "Basic",
      payment: "pending",
      agentIds: [agentId, agent.id],
    };
    const save = (b: typeof owner, json: typeof input) => b(path, { method: "PUT", json });
    expect((await owner(path)).status).toBe(200);
    expect((await member(path)).status).toBe(403);
    expect((await save(member, input)).status).toBe(403);
    expect((await save(owner, { ...input, agentIds: [other.agentId] })).status).toBe(400);
    expect((await save(owner, { ...input, payment: "card" })).status).toBe(400);
    expect((await save(owner, { ...input, tags: ["a,b"] })).status).toBe(400);
    expect((await save(owner, { ...input, agentIds: [agentId, agentId] })).status).toBe(400);
    expect((await save(owner, input)).status).toBe(200);
    expect(await (await admin(path)).json()).toEqual([{ ...input, version: 1 }]);
    const edit = { ...input, version: 1, status: "active", tags: ["Demo"], payment: "paid", plan: "Pro" };
    expect((await save(admin, edit)).status).toBe(200);
    expect((await save(admin, edit)).status).toBe(200);
    expect((await save(owner, { ...edit, status: "closed" })).status).toBe(409);
    expect(await (await owner(path)).json()).toEqual([{ ...edit, version: 2 }]);
    expect(await (await member("/api/app/organizations/" + other.orgId + "/crm")).json()).toEqual([]);
    const audit = await t.db.select().from(schema.auditLog).where(eq(schema.auditLog.targetId, input.id));
    expect(audit.map((a) => a.action).sort()).toEqual(["crm.created", "crm.updated"]);
    expect(new Set(audit.map((a) => a.actorId)).size).toBe(2);
    expect(JSON.stringify(audit)).not.toContain(input.name);
    const race = await Promise.all([
      save(owner, { ...edit, version: 2, plan: "Annual" }),
      save(admin, { ...edit, version: 2, plan: "Monthly" }),
    ]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    const revisions = await t.db.select().from(schema.auditLog).where(eq(schema.auditLog.targetId, input.id));
    expect(revisions.map((r) => r.details.version).sort()).toEqual([1, 2, 3]);
  } finally {
    await t.close();
  }
}, 90000);
