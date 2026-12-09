import { afterEach, describe, expect, test } from "bun:test";
import { createMemoryPubSub, createPostgresPubSub, orgTopic } from "@cyryx-orbit/adapters";
import { type Database, eq, schema } from "@cyryx-orbit/db";
import { createTestDatabase } from "@cyryx-orbit/db/testing";
import {
  type AgentGroupView,
  archiveAgent,
  createAgent,
  createAgentGroup,
  createOrganization,
  deleteAgentGroup,
  ForbiddenError,
  listAgentGroups,
  moveAgentToGroup,
  NotFoundError,
  setReportsTo,
  setSectorSupervisor,
  updateAgentGroup,
  ValidationError,
} from "../src";
import { addMember, addUser } from "./fixtures";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

/** A workspace with three agents (Alya, Bianca, Cosmo, in that order), a member and an admin. */
async function workspace() {
  const t = await createTestDatabase();
  close = t.close;
  const db: Database = t.db;
  const pubsub = createMemoryPubSub();
  const owner = await addUser(db, "ana");
  const { organization: org } = await createOrganization(db, owner.id, { name: "Acme" });
  const agent = (name: string) =>
    createAgent(db, owner.id, org.id, { name, handle: name.toLowerCase() }, { model: "claude-sonnet-5-5" });
  const alya = await agent("Alya");
  const bianca = await agent("Bianca");
  const cosmo = await agent("Cosmo");
  const member = await addMember(db, org.id, "member");
  const admin = await addMember(db, org.id, "admin");
  return { db, pubsub, deps: { db, pubsub }, owner, org, alya, bianca, cosmo, member, admin };
}

/** A group that isn't there (deleted meanwhile, or another workspace's), with the code the apps translate. */
const GONE = { name: "NotFoundError", code: "agent_group.not_found" };

const shape = (groups: AgentGroupView[], names: Record<string, string>) =>
  groups.map((g) => [g.name, g.agentIds.map((id) => names[id] ?? id)]);

describe("agent groups", () => {
  test("a group goes after the others with its agents in order; rename and reorder; everyone reads them", async () => {
    const w = await workspace();
    const names = { [w.alya.id]: "Alya", [w.bianca.id]: "Bianca", [w.cosmo.id]: "Cosmo" };
    expect(await listAgentGroups(w.db, w.member.id, w.org.id)).toEqual([]);
    await createAgentGroup(w.deps, w.owner.id, w.org.id, {
      name: "  Integrations ",
      agentIds: [w.bianca.id, w.alya.id],
    });
    let groups = await createAgentGroup(w.deps, w.admin.id, w.org.id, { name: "Produto" });
    expect(shape(groups, names)).toEqual([
      ["Integrations", ["Bianca", "Alya"]],
      ["Produto", []],
    ]);
    const produto = groups[1]?.id ?? "";
    groups = await updateAgentGroup(w.deps, w.owner.id, w.org.id, produto, { index: 0, name: "Produto e marketing" });
    expect(shape(groups, names)).toEqual([
      ["Produto e marketing", []],
      ["Integrations", ["Bianca", "Alya"]],
    ]);
    // An index past the end is the end.
    groups = await updateAgentGroup(w.deps, w.owner.id, w.org.id, produto, { index: 9 });
    expect(groups.map((g) => g.name)).toEqual(["Integrations", "Produto e marketing"]);
    expect(await listAgentGroups(w.db, w.member.id, w.org.id)).toEqual(groups);
  });

  test("moving an agent: to a place in a group, to another group, out of any; one group at most", async () => {
    const w = await workspace();
    const names = { [w.alya.id]: "Alya", [w.bianca.id]: "Bianca", [w.cosmo.id]: "Cosmo" };
    let groups = await createAgentGroup(w.deps, w.owner.id, w.org.id, {
      name: "Integrations",
      agentIds: [w.alya.id, w.bianca.id],
    });
    const integrations = groups[0]?.id ?? "";
    groups = await createAgentGroup(w.deps, w.owner.id, w.org.id, { name: "Produto" });
    const produto = groups[1]?.id ?? "";

    groups = await moveAgentToGroup(w.deps, w.owner.id, w.org.id, w.cosmo.id, { groupId: integrations, index: 1 });
    expect(shape(groups, names)[0]).toEqual(["Integrations", ["Alya", "Cosmo", "Bianca"]]);
    // Inside its own group: its place among the others.
    groups = await moveAgentToGroup(w.deps, w.owner.id, w.org.id, w.alya.id, { groupId: integrations, index: 2 });
    expect(shape(groups, names)[0]).toEqual(["Integrations", ["Cosmo", "Bianca", "Alya"]]);
    // To another group (the end without an index): out of the first.
    groups = await moveAgentToGroup(w.deps, w.owner.id, w.org.id, w.bianca.id, { groupId: produto });
    expect(shape(groups, names)).toEqual([
      ["Integrations", ["Cosmo", "Alya"]],
      ["Produto", ["Bianca"]],
    ]);
    // A group made with an agent of another group takes it from there.
    groups = await createAgentGroup(w.deps, w.owner.id, w.org.id, { name: "Financeiro", agentIds: [w.cosmo.id] });
    expect(shape(groups, names)).toEqual([
      ["Integrations", ["Alya"]],
      ["Produto", ["Bianca"]],
      ["Financeiro", ["Cosmo"]],
    ]);
    groups = await moveAgentToGroup(w.deps, w.owner.id, w.org.id, w.bianca.id, { groupId: null });
    expect(shape(groups, names)[1]).toEqual(["Produto", []]);
    const [row] = await w.db.select().from(schema.agents).where(eq(schema.agents.id, w.bianca.id));
    expect(row?.groupId).toBeNull();
    // An archived agent leaves the views.
    await archiveAgent(w.db, w.owner.id, w.org.id, w.alya.id);
    expect(shape(await listAgentGroups(w.db, w.owner.id, w.org.id), names)[0]).toEqual(["Integrations", []]);
  });

  test("deleting a group puts its agents back in none; the other groups keep theirs", async () => {
    const w = await workspace();
    await createAgentGroup(w.deps, w.owner.id, w.org.id, { name: "Integrations", agentIds: [w.alya.id, w.bianca.id] });
    const groups = await createAgentGroup(w.deps, w.owner.id, w.org.id, { name: "Produto", agentIds: [w.cosmo.id] });
    const left = await deleteAgentGroup(w.deps, w.owner.id, w.org.id, groups[0]?.id ?? "");
    expect(left).toEqual([
      {
        id: groups[1]?.id ?? "",
        name: "Produto",
        agentIds: [w.cosmo.id],
        color: "graphite",
        icon: "person",
        leadUserId: null,
        backupUserId: null,
        supervisorAgentId: null,
      },
    ]);
    const rows = await w.db.select().from(schema.agents).where(eq(schema.agents.orgId, w.org.id));
    expect(rows.filter((a) => a.groupId === null).map((a) => a.name)).toEqual(
      expect.arrayContaining(["Alya", "Bianca"]),
    );
    await expect(deleteAgentGroup(w.deps, w.owner.id, w.org.id, groups[0]?.id ?? "")).rejects.toMatchObject(GONE);
  });

  test("only owners and admins change them; members read them; nobody outside the workspace does", async () => {
    const w = await workspace();
    const groups = await createAgentGroup(w.deps, w.admin.id, w.org.id, { name: "Integrations" });
    const id = groups[0]?.id ?? "";
    const refused = [
      () => createAgentGroup(w.deps, w.member.id, w.org.id, { name: "Meu grupo" }),
      () => updateAgentGroup(w.deps, w.member.id, w.org.id, id, { name: "Outro" }),
      () => deleteAgentGroup(w.deps, w.member.id, w.org.id, id),
      () => moveAgentToGroup(w.deps, w.member.id, w.org.id, w.alya.id, { groupId: id }),
    ];
    for (const attempt of refused) await expect(attempt()).rejects.toBeInstanceOf(ForbiddenError);
    expect(await listAgentGroups(w.db, w.member.id, w.org.id)).toEqual(groups);
    const stranger = await addUser(w.db, "zoe");
    await expect(listAgentGroups(w.db, stranger.id, w.org.id)).rejects.toBeInstanceOf(ForbiddenError);
  });

  test("a name is needed; another workspace's agents and groups are not found", async () => {
    const w = await workspace();
    await expect(createAgentGroup(w.deps, w.owner.id, w.org.id, { name: "   " })).rejects.toBeInstanceOf(
      ValidationError,
    );
    const other = await createOrganization(w.db, w.owner.id, { name: "Outra" });
    const theirs = await createAgent(
      w.db,
      w.owner.id,
      other.organization.id,
      { name: "Zed", handle: "zed" },
      { model: "claude-sonnet-5-5" },
    );
    const theirGroups = await createAgentGroup(w.deps, w.owner.id, other.organization.id, { name: "Deles" });
    await expect(
      createAgentGroup(w.deps, w.owner.id, w.org.id, { name: "Misto", agentIds: [w.alya.id, theirs.id] }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(await listAgentGroups(w.db, w.owner.id, w.org.id)).toEqual([]);
    await expect(
      moveAgentToGroup(w.deps, w.owner.id, w.org.id, w.alya.id, { groupId: theirGroups[0]?.id ?? "" }),
    ).rejects.toMatchObject(GONE);
    await expect(moveAgentToGroup(w.deps, w.owner.id, w.org.id, theirs.id, { groupId: null })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      updateAgentGroup(w.deps, w.owner.id, w.org.id, theirGroups[0]?.id ?? "", { name: "Nosso" }),
    ).rejects.toMatchObject(GONE);
  });

  test("every change reaches the workspace's open apps: one broadcast each, for them to read the groups again", async () => {
    const w = await workspace();
    const heard: unknown[] = [];
    w.pubsub.subscribe(orgTopic(w.org.id), (e) => heard.push(e));
    const created = await createAgentGroup(w.deps, w.owner.id, w.org.id, { name: "Integrations" });
    const id = created[0]?.id ?? "";
    await moveAgentToGroup(w.deps, w.owner.id, w.org.id, w.alya.id, { groupId: id });
    await updateAgentGroup(w.deps, w.owner.id, w.org.id, id, { name: "APIs" });
    await deleteAgentGroup(w.deps, w.owner.id, w.org.id, id);
    const event = { type: "org.broadcast", orgId: w.org.id, event: { type: "agent.groups" } };
    expect(heard).toEqual([event, event, event, event]);
  });

  test("at the limits every change still goes out over Postgres NOTIFY; a group past them is refused with its code", async () => {
    const w = await workspace();
    const sent: string[] = [];
    const pubsub = await createPostgresPubSub({
      listen: async () => async () => {},
      notify: async (_channel, payload) => {
        sent.push(payload);
      },
    });
    const deps = { db: w.db, pubsub };
    // The longest names in bytes: 80 two-byte letters.
    for (let i = 0; i < 50; i++) {
      const agentIds = i === 49 ? [w.alya.id, w.bianca.id, w.cosmo.id] : [];
      await createAgentGroup(deps, w.owner.id, w.org.id, { name: `${i}`.padEnd(80, "ç"), agentIds });
    }
    await pubsub.close?.();
    expect(sent.map((p) => (JSON.parse(p) as { e: { event: { type: string } } }).e.event.type)).toEqual(
      Array(50).fill("agent.groups"),
    );
    await expect(createAgentGroup(deps, w.owner.id, w.org.id, { name: "Mais um" })).rejects.toMatchObject({
      name: "ValidationError",
      code: "agent_group.too_many",
      params: { max: 50 },
    });
  });

  test("a squad's supervisor is kept as picked, even when another agent leads more lines; clearing undoes it", async () => {
    const w = await workspace();
    const lineOf = async () =>
      Object.fromEntries(
        (await w.db.select().from(schema.agents).where(eq(schema.agents.orgId, w.org.id))).map((a) => [
          a.name,
          a.reportsToAgentId,
        ]),
      );
    const [group] = await createAgentGroup(w.deps, w.owner.id, w.org.id, {
      name: "Sales",
      agentIds: [w.alya.id, w.bianca.id, w.cosmo.id],
    });
    // Bianca supervised before; Alya reports to her too. Picking Alya must not close a loop nor fall back to Bianca.
    await setReportsTo(w.deps, w.owner.id, w.org.id, [
      { agentId: w.alya.id, reportsToAgentId: w.bianca.id },
      { agentId: w.cosmo.id, reportsToAgentId: w.bianca.id },
    ]);
    const picked = await setSectorSupervisor(w.deps, w.owner.id, w.org.id, group?.id ?? "", w.alya.id);
    expect(picked.groups[0]?.supervisorAgentId).toBe(w.alya.id);
    expect(picked.previousSupervisorId).toBeNull();
    expect(await lineOf()).toMatchObject({ Alya: null, Bianca: w.alya.id, Cosmo: w.alya.id });
    expect((await listAgentGroups(w.db, w.member.id, w.org.id))[0]?.supervisorAgentId).toBe(w.alya.id);
    // Cleared: the lines to Alya go, and so does the pick.
    const cleared = await setSectorSupervisor(w.deps, w.owner.id, w.org.id, group?.id ?? "", null);
    expect(cleared.groups[0]?.supervisorAgentId).toBeNull();
    expect(await lineOf()).toMatchObject({ Alya: null, Bianca: null, Cosmo: null });
    // A member without "Edit agents" picks nothing.
    await expect(setSectorSupervisor(w.deps, w.member.id, w.org.id, group?.id ?? "", w.alya.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  test("a squad's supervisor too deep in a line is refused in words, and the pick isn't kept", async () => {
    const w = await workspace();
    const more = async (name: string) =>
      createAgent(w.db, w.owner.id, w.org.id, { name, handle: name.toLowerCase() }, { model: "claude-sonnet-5-5" });
    const dora = await more("Dora");
    const enzo = await more("Enzo");
    // Enzo → Dora → Cosmo: three levels already; Alya and Bianca under Enzo would make four.
    await setReportsTo(w.deps, w.owner.id, w.org.id, [
      { agentId: dora.id, reportsToAgentId: w.cosmo.id },
      { agentId: enzo.id, reportsToAgentId: dora.id },
    ]);
    const [group] = await createAgentGroup(w.deps, w.owner.id, w.org.id, {
      name: "Finance",
      agentIds: [w.alya.id, w.bianca.id],
    });
    await expect(setSectorSupervisor(w.deps, w.owner.id, w.org.id, group?.id ?? "", enzo.id)).rejects.toMatchObject({
      code: "agent.line_deep",
      params: { max: 3 },
    });
    expect((await listAgentGroups(w.db, w.owner.id, w.org.id))[0]?.supervisorAgentId).toBeNull();
  });
});
