import { expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import { archiveAgent, pruneOrbiCopies, sha256 } from "@cyryx-orbit/engine";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

test("a copy is a reviewed snapshot, scoped to its owner, rotated, revocable and never a credential", async () => {
  const t = await createTestServer({});
  try {
    const owner = browser(t);
    const anon = browser(t);
    await signUp(owner, "publisher@example.com");
    const { orgId, agentId, credentialId } = await seedOrg(owner);
    const route = `/api/app/organizations/${orgId}/agents/${agentId}/copy-link`;
    const member = await joinByInvitation(t, owner, orgId, "reader@example.com");
    const input = { name: "Analista", role: "Revisor", instructions: "Revise e mostre um rascunho.", reviewed: true };
    const read = (token: string) => anon("/api/app/orbi-copy/preview", { json: { token } });
    const publish = async () => {
      const res = await owner(route, { json: input });
      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      const { url } = (await res.json()) as { url: string };
      const parsed = new URL(url);
      expect(parsed.pathname).toBe("/orbi-copy");
      expect(parsed.search).toBe("");
      return parsed.hash.slice(1);
    };
    expect((await anon(route)).status).toBe(401);
    expect((await member(route, { json: input })).status).toBe(403);
    expect((await member(route, { method: "DELETE" })).status).toBe(403);
    expect((await owner(route)).status).toBe(200);
    expect(await (await owner(route)).json()).toEqual({ published: false, expiresAt: null });
    for (const fields of [
      { reviewed: false },
      { credentialId },
      { instructions: "https://example.com" },
      { name: "Demo\nTest" },
      { instructions: "a@b.com" },
      { instructions: "api_key = test" },
      { instructions: '{"token":"not-for-publication"}' },
      { role: "Bidi\u202E" },
      { name: "One\tTwo" },
      { instructions: "hidden\u200bvalue" },
      { role: "a".repeat(121) },
      { instructions: "   " },
    ]) {
      expect((await owner(route, { json: { ...input, ...fields } })).status).toBe(400);
    }
    const token = await publish();
    const [saved] = await t.db.select().from(schema.orbiCopies);
    if (!saved) throw new Error("Missing snapshot");
    expect(saved.tokenHash).toBe(sha256(token));
    const status = (await (await owner(route)).json()) as { published: boolean };
    expect(status.published).toBe(true);
    expect(Object.keys(status).sort()).toEqual(["expiresAt", "published"]);
    const preview = await read(token);
    expect(preview.status).toBe(200);
    expect(preview.headers.get("Cache-Control")).toBe("no-store");
    const copy = (await preview.json()) as {
      name: string;
      role: string;
      instructions: string;
      ref: string;
      expiresAt: string;
    };
    expect(copy).toEqual({
      name: input.name,
      role: input.role,
      instructions: input.instructions,
      ref: saved.ref,
      expiresAt: saved.expiresAt.toISOString(),
    });
    expect(JSON.stringify(copy)).not.toContain(credentialId);
    expect((await read("k".repeat(43))).status).toBe(404);
    const receiving = member;
    const { orgId: destination } = await seedOrg(receiving);
    expect((await receiving(route)).status).toBe(403);
    expect([403, 404]).toContain((await receiving(route.replace(orgId, destination), { json: input })).status);
    const bundle = {
      format: "orbit.bundle",
      version: 1,
      source: { app: "orbit", ref: `orbi-copy-${copy.ref}`, name: copy.name, files: [] },
      agents: [
        {
          key: "orbi",
          name: copy.name,
          handle: `orbi-${copy.ref.slice(0, 8)}`,
          role: copy.role,
          instructions: copy.instructions,
          model: null,
          appearance: {},
          skills: [],
        },
      ],
      channels: [],
      skills: [],
      routines: [],
      notes: [],
      todo: [],
      leftOut: [],
    };
    const plan = async (dryRun: boolean) => {
      const res = await receiving(`/api/app/organizations/${destination}/imports`, { json: { bundle, dryRun } });
      expect(res.status).toBe(200);
      return ((await res.json()) as { items: { action: string }[] }).items.map((i) => i.action);
    };
    expect(await plan(true)).toEqual(["create"]);
    expect(await plan(false)).toEqual(["create"]);
    expect(await plan(true)).toEqual(["unchanged"]);
    const second = await publish();
    expect((await read(token)).status).toBe(404);
    expect(((await (await read(second)).json()) as { ref: string }).ref).not.toBe(copy.ref);
    expect(await (await owner(route, { method: "DELETE" })).json()).toEqual({ revoked: true });
    expect((await read(second)).status).toBe(404);
    const third = await publish();
    await t.db
      .update(schema.orbiCopies)
      .set({ expiresAt: new Date(0) })
      .where(eq(schema.orbiCopies.agentId, agentId));
    expect((await read(third)).status).toBe(404);
    await pruneOrbiCopies(t.db);
    expect(await t.db.select().from(schema.orbiCopies)).toHaveLength(0);
    const fourth = await publish();
    await pruneOrbiCopies(t.db);
    expect((await read(fourth)).status).toBe(200);
    await t.db.update(schema.organizations).set({ standing: "hold" }).where(eq(schema.organizations.id, orgId));
    expect((await read(fourth)).status).toBe(404);
    await t.db.update(schema.organizations).set({ standing: "active" }).where(eq(schema.organizations.id, orgId));
    await archiveAgent(t.db, saved.createdBy, orgId, agentId);
    expect((await read(fourth)).status).toBe(404);
    expect(await t.db.select().from(schema.orbiCopies)).toHaveLength(0);
    const remote = `/api/app/organizations/${destination}/agents`;
    const { agents } = (await (await receiving(remote)).json()) as { agents: { id: string; name: string }[] };
    const imported = agents.find((agent) => agent.name === input.name);
    if (!imported) throw new Error("Expected independent copy");
    expect((await receiving(`${remote}/${imported.id}/copy-link`, { json: input })).status).toBe(200);
    expect((await receiving(`${remote}/${imported.id}?purge=true`, { method: "DELETE" })).status).toBe(204);
    expect(await t.db.select().from(schema.orbiCopies)).toHaveLength(0);
  } finally {
    await t.close();
  }
}, 90000);
