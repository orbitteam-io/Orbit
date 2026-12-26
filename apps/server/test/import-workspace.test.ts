import { expect, test } from "bun:test";
import { createHttpApi } from "@cyryx-orbit/client/api/http-client";
import { parsePackage } from "@cyryx-orbit/client/lib/import/index";
import { eq, schema } from "@cyryx-orbit/db";
import { browser, createTestServer, ORIGIN, seedOrg, signUp } from "./harness";

test("file import preview is cancelable and a new client sees only confirmed public resources", async () => {
  const server = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  try {
    const owner = browser(server);
    await signUp(owner, "owner@example.test");
    const { orgId } = await seedOrg(owner);
    const connect = () =>
      createHttpApi({
        baseUrl: ORIGIN,
        fetch: (input, init) => {
          const url = new URL(input);
          expect(url.origin).toBe(ORIGIN);
          return owner(url.pathname + url.search, {
            method: init.method,
            headers: Object.fromEntries(new Headers(init.headers)),
            body: init.body,
          });
        },
      }).imports;
    const source = Bun.file(import.meta.dir + "/fixtures/openbot-import.json");
    const { bundle } = parsePackage([{ name: "openbot-import.json", text: await source.text() }]);
    expect(bundle.agents.map((a) => a.name)).toEqual(["Scout"]);
    expect(bundle.channels.map((c) => c.key)).toEqual(["team"]);
    expect(JSON.stringify(bundle)).not.toContain("excluded-");
    const tables = async () => ({
      agents: await server.db.select().from(schema.agents),
      rooms: await server.db.select().from(schema.channels),
      links: await server.db.select().from(schema.channelMembers),
      items: await server.db.select().from(schema.importItems),
      notes: await server.db.select().from(schema.contextItems),
      messages: await server.db.select().from(schema.messages),
    });
    const counts = async () => Object.values(await tables()).map((rows) => rows.length);
    const before = await counts();
    const preview = await connect().apply(orgId, { bundle, dryRun: true });
    expect(preview.items.map((i) => [i.kind, i.key, i.action])).toEqual([
      ["agent", "scout", "create"],
      ["channel", "team", "create"],
    ]);
    // Cancel at review. Nothing is sent to apply until the next client confirms.
    expect(await counts()).toEqual(before);
    expect(await connect().sources(orgId)).toHaveLength(0);
    const confirmed = await connect().apply(orgId, { bundle, dryRun: false, pick: ["agent:scout", "channel:team"] });
    expect(confirmed.items.map((i) => i.action)).toEqual(["create", "create"]);
    const id = confirmed.items.find((i) => i.kind === "agent")?.targetId;
    const room = confirmed.items.find((i) => i.kind === "channel")?.targetId;
    if (!id || !room) throw new Error("Missing target IDs in import report");
    const [agent] = await server.db.select().from(schema.agents).where(eq(schema.agents.id, id));
    expect(agent).toMatchObject({ orgId, name: "Scout", credentialId: null, backupCredentialId: null });
    expect(agent?.instructions).toContain("Summarize releases.");
    const saved = await tables();
    expect(saved.links.some((l) => l.channelId === room && l.agentId === id)).toBe(true);
    expect(JSON.stringify(saved)).not.toContain("excluded-");
    const reopened = connect();
    expect(await reopened.sources(orgId)).toHaveLength(1);
    const applied = await counts();
    const next = await reopened.apply(orgId, { bundle, dryRun: false });
    expect(next.items.map((i) => i.action)).toEqual(["unchanged", "unchanged"]);
    expect(await counts()).toEqual(applied);
  } finally {
    await server.close();
  }
});
