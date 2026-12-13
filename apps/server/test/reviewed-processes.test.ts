import { expect, test } from "bun:test";
import { and, eq, schema } from "@cyryx-orbit/db";
import { retiredProcess } from "@cyryx-orbit/engine";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

const process = {
  version: 1,
  skill: "Find unresolved items.",
  example: "Synthetic task has no owner.",
  routine: "Prepare a private draft for human review.",
};
const input = {
  name: "Analyst",
  role: "Editor",
  instructions: "Review the provided example only.",
  reviewed: true,
  process,
};
test("reviewed process binds both tenants, user, reviewed body, expiry and revision and installs atomically once", async () => {
  const t = await createTestServer({ env: { ORBIT_PILOT_FEATURES: "growth" } });
  try {
    const owner = browser(t);
    await signUp(owner, "publisher@example.com");

    const { orgId, agentId } = await seedOrg(owner);
    const subscriber = await joinByInvitation(t, owner, orgId, "subscriber@example.com");
    const { orgId: target } = await seedOrg(subscriber);
    const member = await joinByInvitation(t, subscriber, target, "member@example.com");
    const publishPath = `/api/app/organizations/${orgId}/agents/${agentId}/copy-link`;
    const installPath = `/api/app/organizations/${target}/orbi-copy/install`;
    const publish = async () => {
      const pub = await owner(publishPath, { json: input });
      expect(pub.status).toBe(200);
      const token = new URL(((await pub.json()) as { url: string }).url).hash.slice(1);
      const response = await browser(t)("/api/app/orbi-copy/preview", { json: { token } });
      expect(response.status).toBe(200);
      const data = (await response.json()) as { ref: string; process: unknown };
      expect(data.process).toEqual(process);
      return { token, ref: data.ref };
    };
    const preview = { type: "preview" };
    const approve = (proof: string) => ({ type: "install", proof, reviewed: true });
    for (const change of [
      { example: "test@example.com" },
      { skill: "secret=123" },
      { routine: "https://example.org" },
      { files: ["x"] },
      { version: 2 },
    ]) {
      expect((await owner(publishPath, { json: { ...input, process: { ...process, ...change } } })).status).toBe(400);
    }
    const old = await publish();
    const plan = async (source: object) => {
      const result = await subscriber(installPath, { json: { source, decision: preview } });
      expect(result.status).toBe(200);
      const data = (await result.json()) as { state: string; proof: string };
      expect(data.state).toBe("ready");
      return data.proof;
    };
    const oldProof = await plan(old);
    expect((await member(installPath, { json: { source: old, decision: preview } })).status).toBe(403);
    expect((await browser(t)(installPath, { json: { source: old, decision: preview } })).status).toBe(401);
    await owner(publishPath, { method: "DELETE" });
    expect((await subscriber(installPath, { json: { source: old, decision: approve(oldProof) } })).status).toBe(404);
    const source = await publish();
    const proof = await plan(source);
    const send = (ticket: string) => subscriber(installPath, { json: { source, decision: approve(ticket) } });
    expect((await send(oldProof)).status).toBe(400);
    expect((await send(`1000000000000${proof.slice(13)}`)).status).toBe(400);
    expect(
      (await owner(installPath.replace(target, orgId), { json: { source, decision: approve(proof) } })).status,
    ).toBe(400);
    expect((await subscriber(installPath, { json: { source, decision: approve(proof), bundle: {} } })).status).toBe(
      400,
    );
    expect(await t.db.select().from(schema.importItems)).toHaveLength(0);
    const outputs = await Promise.all([send(proof), send(proof)]);
    const receipts = await Promise.all(
      outputs.map(async (r) => r.json() as Promise<{ state: string; agentId: string }>),
    );
    expect(receipts.map((r) => r.state).sort()).toEqual(["created", "existing"]);
    const copy = receipts[0]?.agentId ?? "";
    expect(receipts[1]?.agentId).toBe(copy);
    const [made] = await t.db.select().from(schema.agents).where(eq(schema.agents.id, copy));
    expect(made).toMatchObject({ orgId: target, audienceMode: "owner", machineId: null, credentialId: null });
    expect(await t.db.select().from(schema.agentScopes).where(eq(schema.agentScopes.agentId, copy))).toHaveLength(0);
    const routines = await t.db.select().from(schema.routines).where(eq(schema.routines.agentId, copy));
    expect(routines).toHaveLength(1);
    expect(routines[0]).toMatchObject({ active: false, nextRunAt: null, prompt: process.routine });
    expect(await t.db.select().from(schema.agentSkills).where(eq(schema.agentSkills.agentId, copy))).toHaveLength(1);
    expect(await t.db.select().from(schema.importItems).where(eq(schema.importItems.orgId, target))).toHaveLength(3);
    const cataloguePath = `/api/app/organizations/${target}/master/growth`;
    const listing = await subscriber(cataloguePath);
    expect(listing.status).toBe(200);
    const catalogue = (await listing.json()) as { templates: { ref: string }[] };
    expect(catalogue.templates.map((it) => it.ref)).toEqual(["proposal-v1", "campaign-v1", "dinner-v1"]);
    const template = "campaign-v1";
    const issue = await member(cataloguePath, { json: { template, reason: "safety" } });
    expect(issue.status).toBe(200);
    const catalogueProof = await plan({ template });
    const res = await subscriber(installPath, { json: { source: { template }, decision: approve(catalogueProof) } });
    expect(res.status).toBe(200);
    const id = ((await res.json()) as { agentId: string }).agentId;
    expect(await retiredProcess(t.db, target, id, [template])).toBe(true);
    expect(await retiredProcess(t.db, orgId, id, [template])).toBe(false);
    expect(await retiredProcess(t.db, target, id, [])).toBe(false);
    const [assignment] = await t.db.select().from(schema.agentSkills).where(eq(schema.agentSkills.agentId, id));
    if (!assignment) throw new Error("Assignment missing");
    await t.db
      .insert(schema.agentSkills)
      .values({ orgId: target, agentId: copy, skillId: assignment.skillId, enabled: true });
    expect(await retiredProcess(t.db, target, copy, [template])).toBe(true);
    await t.db
      .update(schema.agents)
      .set({ name: "My local edits" })
      .where(and(eq(schema.agents.orgId, target), eq(schema.agents.id, id)));
    const replay = await subscriber(installPath, { json: { source: { template }, decision: approve(catalogueProof) } });
    expect(await replay.json()).toEqual({ state: "existing", agentId: id });
    const [untouched] = await t.db.select().from(schema.agents).where(eq(schema.agents.id, id));
    expect(untouched?.name).toBe("My local edits");
  } finally {
    await t.close();
  }
}, 90000);

test("pilot off hides processes, review inbox, reporting and catalogue, and keeps text links available", async () => {
  const t = await createTestServer({});
  try {
    const owner = browser(t);
    await signUp(owner, "copy-owner@example.com");
    const { orgId, agentId } = await seedOrg(owner);
    const base = `/api/app/organizations/${orgId}`;
    const path = `${base}/agents/${agentId}/copy-link`;
    const install = `${base}/orbi-copy/install`;
    const preview = { type: "preview" };
    expect((await owner(`${base}/master/growth`)).status).toBe(404);
    expect((await owner(`${base}/master/growth`, { json: { template: "dinner-v1", reason: "safety" } })).status).toBe(
      404,
    );
    expect((await owner(`${base}/master/growth/inbox`, { json: { type: "status" } })).status).toBe(404);
    expect((await owner(install, { json: { source: { template: "proposal-v1" }, decision: preview } })).status).toBe(
      404,
    );
    expect((await owner(path, { json: input })).status).toBe(404);
    const { process: _removed, ...legacy } = input;
    const response = await owner(path, { json: legacy });
    expect(response.status).toBe(200);
    const token = new URL(((await response.json()) as { url: string }).url).hash.slice(1);
    const { ref } = (await (await owner("/api/app/orbi-copy/preview", { json: { token } })).json()) as { ref: string };
    const source = { ref, token };
    const dry = await owner(install, { json: { source, decision: preview } });
    expect(dry.status).toBe(200);
    const { proof } = (await dry.json()) as { proof: string };
    const result = await owner(install, { json: { source, decision: { type: "install", proof, reviewed: true } } });
    expect(result.status).toBe(200);
    expect(await t.db.select().from(schema.importItems)).toHaveLength(1);
    expect(await t.db.select().from(schema.routines)).toHaveLength(0);
  } finally {
    await t.close();
  }
}, 90000);
