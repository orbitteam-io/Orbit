import { expect, test } from "bun:test";
import { orgTopic } from "@cyryx-orbit/adapters";
import { and, eq, schema } from "@cyryx-orbit/db";
import { removeMember, sha256 } from "@cyryx-orbit/engine";
import { scimInstallations } from "../src/routes/app/master-scim";
import { mcp } from "./ai-apps";
import {
  type Browser,
  browser,
  createTestServer,
  GOOGLE_ENV,
  googleSignIn,
  joinByInvitation,
  seedOrg,
  signUp,
  type TestServer,
  unconfirm,
} from "./harness";

const bearer = crypto.randomUUID();
const expiresAt = new Date(Date.now() + 60_000 * 60).toISOString();
const root = "/api/scim/v2/lab/";
const input = {
  schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
  externalId: "directory-7",
  userName: "worker@example.com",
  active: true,
};
const patch = (value: unknown) => ({
  schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
  Operations: [{ op: "Replace", path: "active", value }],
});
const person = async (b: Browser) => ((await (await b("/api/app/me")).json()) as { user: { id: string } }).user.id;
function request(t: TestServer, path: string, method = "GET", json?: unknown, version?: string, secret = bearer) {
  return t.app.request(root + path, {
    method,
    headers: {
      authorization: "Bearer " + secret,
      "Content-Type": "application/scim+json",
      ...(version ? { "If-Match": version } : {}),
    },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
}
function mapping(orgId: string, ownerId: string, userId: string) {
  return {
    id: "lab",
    orgId,
    ownerId,
    expiresAt,
    tokenSha256: sha256(bearer),
    bindings: [{ externalId: input.externalId, userId }],
  };
}
async function setup(t: TestServer, join = false) {
  const owner = browser(t);
  await signUp(owner, "directory-owner@example.com");
  const { orgId, channelId } = await seedOrg(owner);
  const worker = browser(t);
  await signUp(worker, input.userName);
  const ownerId = await person(owner),
    userId = await person(worker);
  if (join) await joinByInvitation(t, owner, orgId, input.userName, { as: worker });
  const auth = mapping(orgId, ownerId, userId);
  t.config.ORBIT_SCIM_INSTALLATIONS = JSON.stringify([auth]);
  const api = "/api/app/organizations/" + orgId;
  return { owner, worker, ownerId, userId, orgId, auth, api, channelId };
}
type Resource = { id: string; active: boolean; meta: { version: string } };
async function enroll(t: TestServer) {
  const created = await request(t, "Users", "POST", input);
  if (created.status !== 201) throw new Error("Enrollment failed " + created.status + " " + (await created.text()));
  const row = (await created.json()) as Resource;
  expect(row.active).toBe(true);
  expect(created.headers.get("ETag")).toBe(row.meta.version);
  expect(created.headers.get("Location")).toEndWith(root + "Users/" + row.id);
  return { row, uri: "Users/" + row.id };
}
test("directory is opt-in, unmapped and private workspaces always refuse requests", async () => {
  const profiles: Record<string, string>[] = [
    { ORBIT_PILOT_FEATURES: "team" },
    { ORBIT_PILOT_FEATURES: "scim", ORBIT_LOCAL_PROFILE: "private" },
  ];
  for (const env of profiles) {
    const t = await createTestServer({ env });
    try {
      expect((await request(t, "Users")).status).toBe(404);
    } finally {
      await t.close();
    }
  }
}, 90000);
test("ambiguous, self-authorizing and expired directory configuration fails closed", () => {
  const first = mapping(crypto.randomUUID(), "admin", "other");
  const second = { ...first, id: "another", orgId: crypto.randomUUID() };
  expect(scimInstallations(JSON.stringify([first]))).toHaveLength(1);
  for (const items of [
    [first, second],
    [first, { ...second, tokenSha256: sha256("other"), orgId: first.orgId }],
    [{ ...first, expiresAt: new Date(0).toISOString() }],
    [{ ...first, bindings: [...first.bindings, ...first.bindings] }],
    [{ ...first, bindings: [{ externalId: "d", userId: first.ownerId }] }],
    [{ ...first, token: bearer }],
  ])
    expect(scimInstallations(JSON.stringify(items))).toHaveLength(0);
  expect(scimInstallations("{")).toHaveLength(0);
});
test("verified directory member is admitted once, removed twice safely and restored only with current version", async () => {
  const t = await createTestServer({ env: { ALLOW_SIGNUP: "true", ORBIT_PILOT_FEATURES: "scim" } });
  try {
    const { worker, owner, userId, orgId, api, auth } = await setup(t);
    const elsewhere = await seedOrg(worker);
    const members = () => worker(api + "/members");
    expect((await owner(root + "Users")).status).toBe(401);
    expect((await request(t, "Users", "GET", undefined, undefined, crypto.randomUUID())).status).toBe(401);
    t.config.ORBIT_PILOT_WORKSPACES = [elsewhere.orgId];
    expect((await request(t, "Users")).status).toBe(404);
    t.config.ORBIT_PILOT_WORKSPACES = [orgId];
    expect(await (await request(t, "ServiceProviderConfig")).json()).toMatchObject({
      patch: { supported: true },
      etag: { supported: true },
    });
    expect((await members()).status).toBe(403);
    const first = await request(t, "Users");
    expect(first.headers.get("content-type")).toContain("application/scim+json");
    expect(first.headers.get("cache-control")).toContain("no-store");
    expect(await first.json()).toMatchObject({ totalResults: 0, Resources: [] });
    for (const item of [
      { ...input, roles: ["owner"] },
      { ...input, password: "unset" },
      { ...input, active: false },
      { ...input, emails: [{ value: "other@example.com" }] },
    ])
      expect((await request(t, "Users", "POST", item)).status).toBe(400);
    expect((await request(t, "Users", "POST", { ...input, externalId: "someone-else" })).status).toBe(403);
    expect((await request(t, "Users", "POST", { ...input, userName: "other@example.com" })).status).toBe(403);
    await unconfirm(t, input.userName);
    expect((await request(t, "Users", "POST", input)).status).toBe(403);
    await t.db.update(schema.users).set({ emailVerified: true }).where(eq(schema.users.id, userId));
    const { row, uri } = await enroll(t);
    expect(row.id).not.toBe(userId);
    expect((await request(t, "Users", "POST", input)).status).toBe(409);
    const filtered = await request(t, "Users?filter=" + encodeURIComponent('userName eq "WORKER@example.com"'));
    expect(await filtered.json()).toMatchObject({ totalResults: 1, Resources: [{ id: row.id }] });
    expect(await (await request(t, "Users?count=0")).json()).toMatchObject({ totalResults: 1, Resources: [] });
    expect((await request(t, "Users?filter=garbage")).status).toBe(400);
    expect((await members()).status).toBe(200);
    const token = await worker(api + "/tokens", { json: { name: "Demo sync", access: "read", expiresInDays: 30 } });
    expect(token.status).toBe(201);
    const secret = ((await token.json()) as { secret: string }).secret;
    const tools = () => mcp(t, secret, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect((await tools()).status).toBe(200);
    const grants = async () =>
      t.db
        .select()
        .from(schema.appGrants)
        .where(and(eq(schema.appGrants.orgId, orgId), eq(schema.appGrants.userId, userId)));
    expect((await grants())[0]?.revokedAt).toBeNull();
    const revoked: unknown[] = [];
    t.adapters.pubsub.subscribe(orgTopic(orgId), (event) => {
      if (event.type === "membership.revoked") revoked.push(event);
    });
    expect((await request(t, uri, "PATCH", patch(false), 'W/"stale"')).status).toBe(412);
    expect((await members()).status).toBe(200);
    const outcomes = await Promise.all([
      request(t, uri, "PATCH", patch(false)),
      request(t, uri, "PATCH", patch("False")),
    ]);
    expect(outcomes.map((r) => r.status)).toEqual([200, 200]);
    const [left, right] = await Promise.all(outcomes.map((r) => r.json() as Promise<Resource>));
    expect(left).toEqual(right);
    expect(left?.active).toBe(false);
    expect(revoked).toEqual([{ type: "membership.revoked", orgId, userId }]);
    expect((await members()).status).toBe(403);
    expect((await worker("/api/app/organizations/" + elsewhere.orgId + "/members")).status).toBe(200);
    expect((await grants())[0]?.revokedAt).toBeInstanceOf(Date);
    const tokens = await t.db
      .select()
      .from(schema.appTokens)
      .where(eq(schema.appTokens.grantId, (await grants())[0]?.id ?? ""));
    expect(tokens.length).toBeGreaterThan(0);
    expect(tokens.every((x) => x.revokedAt)).toBe(true);
    expect((await tools()).status).toBe(401);
    expect((await request(t, uri, "PATCH", patch(true))).status).toBe(412);
    expect((await request(t, uri, "PATCH", patch(true), row.meta.version)).status).toBe(412);
    const restored = await request(t, uri, "PATCH", patch(true), left?.meta.version);
    expect(restored.status).toBe(200);
    expect((await tools()).status).toBe(401);
    expect((await members()).status).toBe(200);
    expect((await grants())[0]?.revokedAt).toBeInstanceOf(Date);
    expect((await request(t, uri, "PATCH", patch(false))).status).toBe(412);
    expect((await request(t, uri, "DELETE", undefined, restored.headers.get("ETag") ?? "")).status).toBe(204);
    expect((await request(t, uri, "DELETE")).status).toBe(404);
    expect((await request(t, uri)).status).toBe(404);
    expect((await request(t, "Users", "POST", input)).status).toBe(409);
    expect(await (await request(t, "Users")).json()).toMatchObject({ totalResults: 0 });
    expect(revoked).toHaveLength(2);
    const events = await t.db.select().from(schema.auditLog).where(eq(schema.auditLog.orgId, orgId));
    const scim = events.filter((x) => x.action.startsWith("scim."));
    expect(scim).toHaveLength(4);
    expect(JSON.stringify(scim)).not.toContain(input.userName);
    expect(JSON.stringify(scim)).not.toContain(bearer);
    t.config.ORBIT_SCIM_INSTALLATIONS = JSON.stringify([{ ...auth, expiresAt: new Date(0).toISOString() }]);
    expect((await request(t, "Users")).status).toBe(401);
  } finally {
    await t.close();
  }
}, 90000);
test("a configured group projects only managed people and stale directory events leave manual reinvitations intact", async () => {
  const t = await createTestServer({ env: { ALLOW_SIGNUP: "true", ORBIT_PILOT_FEATURES: "scim" } });
  try {
    const { owner, worker, userId, orgId, auth, api, ownerId } = await setup(t, true);
    const groupId = crypto.randomUUID();
    await t.db.insert(schema.orgRoles).values({ id: groupId, kind: "custom", name: "Sales", orgId, position: 7 });
    await t.db
      .insert(schema.organizationMemberRoles)
      .values([userId, ownerId].map((userId) => ({ orgId, userId, roleId: groupId })));
    t.config.ORBIT_SCIM_INSTALLATIONS = JSON.stringify([{ ...auth, groupIds: [groupId, crypto.randomUUID()] }]);
    const { row, uri } = await enroll(t);
    const groups = await (await request(t, "Groups")).json();
    expect(groups).toMatchObject({
      totalResults: 1,
      Resources: [{ id: groupId, displayName: "Sales", members: [{ value: row.id }] }],
    });
    expect(JSON.stringify(groups)).not.toContain(ownerId);
    expect((await request(t, "Groups/" + groupId, "PATCH", patch(false))).status).toBe(405);
    const m = schema.organizationMembers;
    await t.db
      .update(m)
      .set({ role: "owner" })
      .where(and(eq(m.orgId, orgId), eq(m.userId, userId)));
    expect((await request(t, uri, "DELETE")).status).toBe(403);
    await t.db
      .update(m)
      .set({ role: "member" })
      .where(and(eq(m.orgId, orgId), eq(m.userId, ownerId)));
    expect((await request(t, uri)).status).toBe(403);
    await t.db
      .update(m)
      .set({ role: "owner" })
      .where(and(eq(m.orgId, orgId), eq(m.userId, ownerId)));
    await t.db
      .update(m)
      .set({ role: "member" })
      .where(and(eq(m.orgId, orgId), eq(m.userId, userId)));
    await removeMember(t.db, ownerId, orgId, userId, { pubsub: t.adapters.pubsub });
    expect(await (await request(t, uri)).json()).toMatchObject({ active: false });
    await joinByInvitation(t, owner, orgId, input.userName, { as: worker });
    expect((await request(t, uri, "DELETE")).status).toBe(409);
    expect((await worker(api + "/members")).status).toBe(200);
    expect((await request(t, "Groups/" + groupId)).status).toBe(200);
    expect(await (await request(t, "Groups/" + groupId)).json()).toMatchObject({ members: [] });
  } finally {
    await t.close();
  }
}, 90000);
test("former sessions, outstanding direct invitations and a fresh verified sign-in cannot reopen workspace history", async () => {
  const t = await createTestServer({ env: { ...GOOGLE_ENV, ALLOW_SIGNUP: "true", ORBIT_PILOT_FEATURES: "scim" } });
  try {
    const { worker, owner, userId, api, channelId } = await setup(t);
    const invitation = await owner(api + "/invitations", { json: { email: input.userName } });
    expect(invitation.status).toBe(201);
    const invitationId = ((await invitation.json()) as { url: string }).url.split("/invite/")[1] ?? "";
    expect(invitationId).not.toBe("");
    const { uri } = await enroll(t);
    const history = api + "/channels/" + channelId + "/messages";
    const sent = await owner(history, { json: { body: "PRIVATE_HISTORY_EXAMPLE" } });
    expect(sent.ok).toBe(true);
    expect(await (await worker(history)).text()).toContain("PRIVATE_HISTORY_EXAMPLE");
    expect((await request(t, uri, "PATCH", patch(false))).status).toBe(200);
    const prior = await worker(history);
    expect(prior.status).toBe(403);
    expect(await prior.text()).not.toContain("PRIVATE_HISTORY_EXAMPLE");
    expect((await worker("/api/app/invitations/" + invitationId + "/accept", { json: {} })).ok).toBe(false);
    const fresh = await googleSignIn(t, "web", input.userName);
    expect(await person(fresh.browser)).toBe(userId);
    expect((await fresh.browser(history)).status).toBe(403);
    expect(await (await owner(history)).text()).toContain("PRIVATE_HISTORY_EXAMPLE");
    const matching = await t.db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, input.userName));
    expect(matching).toEqual([{ id: userId }]);
  } finally {
    await t.close();
  }
}, 90000);
test("a workspace with an elevated everyone role admits nobody through the directory", async () => {
  const t = await createTestServer({ env: { ALLOW_SIGNUP: "true", ORBIT_PILOT_FEATURES: "scim" } });
  try {
    const { orgId, api, worker } = await setup(t);
    const roles = schema.orgRoles;
    await t.db
      .update(roles)
      .set({ permissions: ["administrator"] })
      .where(and(eq(roles.orgId, orgId), eq(roles.kind, "everyone")));
    expect((await request(t, "Users", "POST", input)).status).toBe(403);
    expect((await worker(api + "/members")).status).toBe(403);
    expect(await (await request(t, "Users")).json()).toMatchObject({ totalResults: 0 });
  } finally {
    await t.close();
  }
}, 90000);
