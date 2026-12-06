import { afterEach, expect, test } from "bun:test";
import { and, eq, schema } from "@cyryx-orbit/db";
import { type Browser, browser, createTestServer, joinByInvitation, seedOrg, signUp, type TestServer } from "./harness";

/**
 * "Who can edit" over the API (ADR 0085, addendum of 2026-11-17): `PATCH …/agents/{id}` saves `editors`, and every
 * agent tells the person reading it what they may do with it (`canManage`, `canEdit`, `canManageRoutines`).
 */

let t: TestServer;
afterEach(() => t.close());

type Editors = { userIds: string[]; roleIds: string[] };
type ListedAgent = {
  id: string;
  instructions: string;
  seesDetails: boolean;
  canTalk: boolean;
  canManage: boolean;
  canEdit: boolean;
  canManageRoutines: boolean;
  editors: Editors;
};

const userIdOf = async (b: Browser) => ((await (await b("/api/app/me")).json()) as { user: { id: string } }).user.id;

/** The owner's workspace and its Deimos (theirs, answering everyone); Selena and Bianca, members; Lara, "Edit agents". */
async function start() {
  t = await createTestServer();
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, agentId } = await seedOrg(owner);
  const org = `/api/app/organizations/${orgId}`;
  const selena = await joinByInvitation(t, owner, orgId, "selena@example.com");
  const bianca = await joinByInvitation(t, owner, orgId, "bianca@example.com");
  const lara = await joinByInvitation(t, owner, orgId, "lara@example.com");
  const ids = {
    owner: await userIdOf(owner),
    selena: await userIdOf(selena),
    bianca: await userIdOf(bianca),
    lara: await userIdOf(lara),
  };
  const leads = await owner(`${org}/roles`, { json: { name: "Leads", permissions: ["manage_agents"] } });
  expect(leads.status).toBe(201);
  const { id: leadsId } = (await leads.json()) as { id: string };
  const given = await owner(`${org}/members/${ids.lara}/roles`, { method: "PUT", json: { roleIds: [leadsId] } });
  expect(given.status).toBe(200);
  const listed = async (b: Browser) =>
    ((await (await b(`${org}/agents`)).json()) as { agents: ListedAgent[] }).agents.find((a) => a.id === agentId);
  const patch = (b: Browser, json: unknown) => b(`${org}/agents/${agentId}`, { method: "PATCH", json });
  return { owner, selena, bianca, lara, orgId, org, agentId, ids, listed, patch };
}

const rights = (a: ListedAgent | undefined) =>
  a && { canManage: a.canManage, canEdit: a.canEdit, canManageRoutines: a.canManageRoutines };

/** The agent's row as saved. */
const rowOf = async (agentId: string) => {
  const [row] = await t.db.select().from(schema.agents).where(eq(schema.agents.id, agentId));
  return row;
};

test('"Who can edit" is saved with PATCH and audited; each viewer reads what they may do with the agent', async () => {
  const { owner, selena, bianca, lara, agentId, ids, listed, patch } = await start();
  const saved = await patch(owner, { editors: { userIds: [ids.selena, ids.owner], roleIds: [] } });
  expect(saved.status).toBe(200);
  // Its owner always edits it: naming them adds nothing.
  expect(((await saved.json()) as ListedAgent).editors).toEqual({ userIds: [ids.selena], roleIds: [] });
  const audit = await t.db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.action, "agent.editors_changed"), eq(schema.auditLog.targetId, agentId)));
  expect(audit).toMatchObject([{ actorId: ids.owner, details: { to: { userIds: [ids.selena], roleIds: [] } } }]);

  expect(rights(await listed(owner))).toEqual({ canManage: true, canEdit: true, canManageRoutines: true });
  // It answers everyone: "Edit agents" reaches it.
  expect(rights(await listed(lara))).toEqual({ canManage: true, canEdit: true, canManageRoutines: true });
  expect(rights(await listed(selena))).toEqual({ canManage: false, canEdit: true, canManageRoutines: true });
  expect(rights(await listed(bianca))).toEqual({ canManage: false, canEdit: false, canManageRoutines: false });
  // Whoever sees how it works sees who edits it.
  expect((await listed(bianca))?.editors).toEqual({ userIds: [ids.selena], roleIds: [] });

  // Selena edits how it works; what gives it more, and who edits it, aren't hers.
  const edited = await patch(selena, { instructions: "Responda em português.", role: "Revisora" });
  expect(edited.status).toBe(200);
  expect(await edited.json()).toMatchObject({
    instructions: "Responda em português.",
    role: "Revisora",
    canEdit: true,
    canManage: false,
  });
  for (const json of [{ monthlyBudgetUsd: 10 }, { name: "Outro" }, { editors: { userIds: [], roleIds: [] } }])
    expect((await patch(selena, json)).status).toBe(403);
});

test('a member with "Edit agents" outside a private agent reads its facts and changes nothing of it', async () => {
  const { owner, selena, lara, org, agentId, ids, listed, patch } = await start();
  const kept = await patch(owner, {
    audience: { mode: "owner", userIds: [] },
    editors: { userIds: [ids.selena], roleIds: [] },
  });
  expect(kept.status).toBe(200);
  expect(await listed(lara)).toMatchObject({
    seesDetails: false,
    canTalk: false,
    canManage: false,
    canEdit: false,
    canManageRoutines: false,
    instructions: "",
    editors: { userIds: [], roleIds: [] },
  });
  // Its page shows its facts, who edits it among them.
  expect(await (await lara(`${org}/agents/${agentId}`)).json()).toMatchObject({
    seesDetails: false,
    factsOnly: true,
    canManage: false,
    canEdit: false,
    canManageRoutines: false,
    editors: { userIds: [ids.selena], roleIds: [] },
  });
  for (const json of [{ role: "QA" }, { monthlyBudgetUsd: 10 }, { editors: { userIds: [ids.lara], roleIds: [] } }])
    expect((await patch(lara, json)).status).toBe(403);
  // Who it names still sees how it works and edits it, without talking to it.
  expect(await listed(selena)).toMatchObject({ seesDetails: true, canTalk: false, canEdit: true, canManage: false });
  expect((await patch(selena, { role: "QA" })).status).toBe(200);
});

test('an agent made with "Who can edit" starts with it', async () => {
  const { owner, org, ids } = await start();
  const made = await owner(`${org}/agents`, {
    json: { name: "Ida", handle: "ida", editors: { userIds: [ids.selena], roleIds: [] } },
  });
  expect(made.status).toBe(201);
  expect(await made.json()).toMatchObject({
    editors: { userIds: [ids.selena], roleIds: [] },
    canManage: true,
    canEdit: true,
    canManageRoutines: true,
  });
});

test("one PATCH is decided against the agent as it was: who manages it leaves themselves out and names themselves", async () => {
  const { lara, agentId, ids, listed, patch } = await start();
  // Deimos answers everyone, so Lara's "Edit agents" reaches it: who talks to it, her name in its list and its role go
  // together, though the audience leaves her out before the list is saved.
  const saved = await patch(lara, {
    role: "QA",
    audience: { mode: "people", userIds: [ids.bianca] },
    editors: { userIds: [ids.lara], roleIds: [] },
  });
  expect(saved.status).toBe(200);
  expect(await saved.json()).toMatchObject({
    role: "QA",
    audience: { mode: "people", userIds: [ids.bianca] },
    editors: { userIds: [ids.lara], roleIds: [] },
    canManage: false,
    canEdit: true,
  });
  expect(await rowOf(agentId)).toMatchObject({
    role: "QA",
    audienceMode: "people",
    audienceUserIds: [ids.bianca],
    editorUserIds: [ids.lara],
  });
  // From now on she edits it without managing it.
  expect(rights(await listed(lara))).toEqual({ canManage: false, canEdit: true, canManageRoutines: true });
  expect((await patch(lara, { monthlyBudgetUsd: 10 })).status).toBe(403);
});

test("a PATCH with one part the person may not make, or one value refused, changes nothing", async () => {
  const { owner, selena, agentId, ids, patch } = await start();
  expect((await patch(owner, { editors: { userIds: [ids.selena], roleIds: [] } })).status).toBe(200);
  const before = await rowOf(agentId);
  // Selena edits its role, not who edits it: the role she sent with it isn't saved either.
  const mixed = await patch(selena, { role: "QA", editors: { userIds: [ids.selena, ids.bianca], roleIds: [] } });
  expect(mixed.status).toBe(403);
  // Its owner makes every part, but a role that isn't the workspace's refuses the whole change.
  const refused = await patch(owner, {
    role: "QA",
    audience: { mode: "people", userIds: [ids.bianca], roleIds: [crypto.randomUUID()] },
    editors: { userIds: [], roleIds: [] },
  });
  expect(refused.status).toBe(400);
  expect(await rowOf(agentId)).toMatchObject({
    role: before?.role,
    audienceMode: "everyone",
    audienceUserIds: [],
    editorUserIds: [ids.selena],
    updatedAt: before?.updatedAt,
  });
});

test('"Edit agents" makes someone an agent whose audience leaves its creator out and names them: once, with both', async () => {
  const { lara, orgId, org, ids } = await start();
  const made = await lara(`${org}/agents`, {
    json: {
      name: "Ida",
      handle: "ida",
      ownerUserId: ids.owner,
      audience: { mode: "people", userIds: [ids.bianca] },
      editors: { userIds: [ids.lara], roleIds: [] },
      appearance: { color: "rose", eyes: "dots", accessory: "moon" },
    },
  });
  expect(made.status).toBe(201);
  expect(await made.json()).toMatchObject({
    ownerUserId: ids.owner,
    audience: { mode: "people", userIds: [ids.bianca] },
    editors: { userIds: [ids.lara], roleIds: [] },
    appearance: { color: "rose", eyes: "dots", accessory: "moon" },
    canManage: false,
    canEdit: true,
  });
  const ida = await t.db
    .select()
    .from(schema.agents)
    .where(and(eq(schema.agents.orgId, orgId), eq(schema.agents.handle, "ida")));
  expect(ida).toMatchObject([{ audienceMode: "people", audienceUserIds: [ids.bianca], editorUserIds: [ids.lara] }]);
});
