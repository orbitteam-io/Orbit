import { expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { and, eq, schema } from "@cyryx-orbit/db";
import { removeMember } from "@cyryx-orbit/engine";
import { monitorEvent, monitorInstallations } from "../src/routes/app/master-monitor-domain";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

const organizationId = crypto.randomUUID();
const webhookId = crypto.randomUUID();
const actor = crypto.randomUUID();
const resource = crypto.randomUUID();
const serviceId = "P87DEFG";
const iso = (ms = Date.now()) => new Date(ms).toISOString();
const linear = (now = Date.now()) => ({
  organizationId,
  webhookId,
  webhookTimestamp: now,
  action: "update",
  type: "Issue",
  createdAt: iso(now),
  actor: { type: "user", id: actor, email: "private@example.com" },
  data: { id: resource, description: "Private contents \u00e9", url: "https://never.invalid" },
});
const incident = (now = Date.now()) => ({
  event: {
    id: crypto.randomUUID(),
    event_type: "incident.acknowledged",
    resource_type: "incident",
    occurred_at: iso(now),
    agent: { type: "user_reference", id: "PLH1HKV", summary: "Private actor" },
    data: {
      type: "incident",
      id: "PGR0VU2",
      title: "Private title",
      service: { id: serviceId, type: "service_reference" },
    },
  },
});
function config(orgId: string = crypto.randomUUID(), userId = "internal-user", memberSince = iso()) {
  const base = { orgId, expiresAt: iso(Date.now() + 3600000) };
  return [
    {
      ...base,
      provider: "linear" as const,
      id: "issues",
      organizationId,
      webhookId,
      secret: crypto.randomUUID(),
      bindings: [{ actor, userId, memberSince }],
    },
    {
      ...base,
      provider: "pagerduty" as const,
      id: "incidents",
      serviceId,
      secret: crypto.randomUUID(),
      bindings: [{ actor: "PLH1HKV", userId, memberSince }],
    },
  ] as const;
}
type Install = ReturnType<typeof config>[number];
const bytes = (body: string) => new TextEncoder().encode(body);
function signed(i: Install, body: string) {
  const signature = createHmac("sha256", i.secret).update(body).digest("hex");
  const headers = new Headers({ "content-type": "application/json; charset=utf-8" });
  if (i.provider === "linear") {
    headers.set("linear-signature", signature);
    headers.set("linear-delivery", crypto.randomUUID());
    headers.set("linear-event", "Issue");
    headers.set("linear-timestamp", String(Date.now()));
  } else headers.set("x-pagerduty-signature", "v1=" + "0".repeat(64) + ", v1=" + signature);
  return headers;
}
test("monitor refuses expired, ambiguous, reused and malformed installations", () => {
  const [l, p] = config();
  const parse = (...entries: unknown[]) => monitorInstallations(JSON.stringify(entries));
  expect(parse(l, p)).toHaveLength(2);
  expect(monitorInstallations("{bad")).toEqual([]);
  expect(parse({ ...l, expiresAt: iso(0) })).toEqual([]);
  expect(parse({ ...l, bindings: [...l.bindings, ...l.bindings] })).toEqual([]);
  expect(parse(l, { ...p, secret: l.secret })).toEqual([]);
  expect(parse(l, { ...p, id: l.id })).toEqual([]);
  expect(parse(p, { ...p, id: "other", orgId: crypto.randomUUID(), secret: l.secret })).toEqual([]);
  expect(parse({ ...p, secret: "short" })).toEqual([]);
  expect(parse({ ...l, bindings: [{ actor, userId: "internal-user" }] })).toEqual([]);
});

test("verification covers original bytes, signed age, source, provider version and human actors", () => {
  const [l, p] = config();
  const now = Date.now();
  const issue = linear(now);
  const { event } = incident(now);
  function verify(i: Install, payload: unknown, mutate?: (headers: Headers) => void, suffix = "") {
    const raw = JSON.stringify(payload, null, 2);
    const headers = signed(i, raw);
    mutate?.(headers);
    const [installation] = monitorInstallations(JSON.stringify([i]));
    if (!installation) throw new Error("installation");
    return monitorEvent("test", installation, bytes(raw + suffix), headers, now);
  }
  expect(verify(l, issue)?.data.kind).toBe("issue.update");
  expect(
    verify(l, { ...issue, type: "Comment", action: "remove" }, (h) => h.set("linear-event", "Comment"))?.data.kind,
  ).toBe("comment.remove");
  expect(verify(l, issue, undefined, " ")).toBeNull();
  expect(verify(l, issue, (h) => h.set("linear-signature", "0"))).toBeNull();
  expect(verify(l, issue, (h) => h.set("linear-event", "Comment"))).toBeNull();
  for (const patch of [
    { organizationId: crypto.randomUUID() },
    { webhookId: crypto.randomUUID() },
    { webhookTimestamp: now - 60001 },
    { webhookTimestamp: now + 60001 },
    { action: "other" },
  ])
    expect(verify(l, { ...issue, ...patch })).toBeNull();
  for (const value of [null, { id: actor, type: "integration" }, { type: "user", id: crypto.randomUUID() }])
    expect(verify(l, { ...issue, actor: value })).toBeUndefined();
  for (const value of [null, { ...event.agent, type: "service_reference" }, { ...event.agent, id: "other" }])
    expect(verify(p, { event: { ...event, agent: value } })).toBeUndefined();
  expect(verify(p, { event })?.data.kind).toBe("incident.acknowledged");
  expect(verify(p, { event }, undefined, " ")).toBeNull();
  expect(
    verify(p, { event }, (h) =>
      h.set("x-pagerduty-signature", h.get("x-pagerduty-signature")?.replaceAll("v1=", "v2=") ?? ""),
    ),
  ).toBeNull();
  for (const patch of [
    { occurred_at: iso(now + 300001) },
    { occurred_at: iso(now - 300001) },
    { data: { ...event.data, service: { ...event.data.service, id: "other" } } },
    { event_type: "incident.annotated" },
  ])
    expect(verify(p, { event: { ...event, ...patch } })).toBeNull();
});

test("monitor is off by default and private profile blocks both routes", async () => {
  const profiles: Record<string, string>[] = [
    { ORBIT_PILOT_FEATURES: "governance" },
    { ORBIT_PILOT_FEATURES: "governance,monitor", ORBIT_LOCAL_PROFILE: "private" },
  ];
  for (const env of profiles) {
    const t = await createTestServer({ env });
    try {
      const owner = browser(t);
      await signUp(owner, "disabled@monitor.example");
      const { orgId } = await seedOrg(owner);
      const [l] = config(orgId);
      t.config.ORBIT_MONITOR_INSTALLATIONS = JSON.stringify([l]);
      const body = JSON.stringify(linear());
      expect(
        (await t.app.request("/api/orbit-monitor/issues", { method: "POST", body, headers: signed(l, body) })).status,
      ).toBe(404);
      expect((await owner("/api/app/organizations/" + l.orgId + "/master/monitor")).status).toBe(404);
    } finally {
      await t.close();
    }
  }
}, 90000);

test("admin sees only current scoped receipts, retries collapse and removal or a later rejoin revokes access", async () => {
  const t = await createTestServer({ env: { ORBIT_PILOT_FEATURES: "governance,monitor" } });
  try {
    const owner = browser(t);
    await signUp(owner, "admin@monitor.example");
    const { orgId } = await seedOrg(owner);
    const email = "actor@monitor.example";
    const member = await joinByInvitation(t, owner, orgId, email);
    const { orgId: other } = await seedOrg(member);
    const { users, organizationMembers: m, orbitRecords, organizations } = schema;
    const [person] = await t.db
      .select({ userId: users.id, since: m.createdAt })
      .from(users)
      .innerJoin(m, eq(users.id, m.userId))
      .where(and(eq(users.email, email), eq(m.orgId, orgId)));
    const [admin] = await t.db.select().from(users).where(eq(users.email, "admin@monitor.example"));
    if (!person || !admin) throw new Error("users");
    const [l, p] = config(orgId, person.userId, person.since.toISOString());
    const url = "/api/app/organizations/" + orgId + "/master/monitor";
    const list = async () =>
      (await (await owner(url)).json()) as {
        providers: string[];
        events: { id: string; kind: string; reference: string; receivedAt: string; occurredAt: string }[];
      };
    const post = async (i: Install, payload: unknown, path = i.id) => {
      const body = JSON.stringify(payload);
      const response = await t.app.request("/api/orbit-monitor/" + path, {
        method: "POST",
        headers: signed(i, body),
        body,
      });
      return response.status;
    };
    const empty = { providers: [], events: [] };
    expect((await browser(t)(url)).status).toBe(401);
    expect((await member(url)).status).toBe(403);
    expect(await list()).toEqual(empty);
    expect(await post(l, linear())).toBe(404);
    t.config.ORBIT_MONITOR_INSTALLATIONS = JSON.stringify([l, p]);
    t.config.ORBIT_PILOT_WORKSPACES = [other];
    expect((await owner(url)).status).toBe(404);
    expect(await post(l, linear())).toBe(404);
    t.config.ORBIT_PILOT_WORKSPACES = [orgId, other];
    expect((await owner(url)).headers.get("cache-control")).toContain("no-store");
    expect(await post(l, linear(), p.id)).toBe(403);
    expect((await owner("/api/orbit-monitor/issues", { json: linear() })).status).toBe(403);
    const issue = linear();
    const alert = incident();
    expect(await post(p, { event: { ...alert.event, agent: null } })).toBe(204);
    expect(await post(l, { ...issue, actor: { ...issue.actor, id: crypto.randomUUID() } })).toBe(204);
    expect((await list()).events).toHaveLength(0);
    expect(await Promise.all([post(l, issue), post(l, issue)])).toEqual([204, 204]);
    expect(await post(l, { ...issue, webhookTimestamp: Date.now() })).toBe(204);
    expect(await post(p, alert)).toBe(204);
    expect(await post(p, alert)).toBe(204);
    const feed = await list();
    expect(feed.providers).toEqual(["linear", "pagerduty"]);
    expect(feed.events.map((e) => e.kind)).toEqual(["incident.acknowledged", "issue.update"]);
    expect(feed.events[0]?.occurredAt).toBe(alert.event.occurred_at);
    expect(await (await member(url.replace(orgId, other))).json()).toEqual(empty);
    const stored = await t.db.select().from(orbitRecords).where(eq(orbitRecords.area, "monitor"));
    expect(stored).toHaveLength(2);
    for (const value of [
      l.secret,
      p.secret,
      l.organizationId,
      actor,
      serviceId,
      p.bindings[0].actor,
      alert.event.id,
      alert.event.data.id,
      resource,
      person.userId,
      "private@example",
      "Private",
      "never.invalid",
    ])
      expect(JSON.stringify([stored, feed])).not.toContain(value);
    t.config.ORBIT_MONITOR_INSTALLATIONS = JSON.stringify([p]);
    expect((await list()).events.map((e) => e.kind)).toEqual(["incident.acknowledged"]);
    expect(await post(l, issue)).toBe(404);
    await t.db.update(organizations).set({ standing: "hold" }).where(eq(organizations.id, orgId));
    expect(await post(p, incident())).toBe(403);
    await t.db.update(organizations).set({ standing: "active" }).where(eq(organizations.id, orgId));
    await t.db.update(users).set({ blockedAt: new Date() }).where(eq(users.id, person.userId));
    expect(await post(p, incident())).toBe(403);
    expect(await list()).toEqual(empty);
    await t.db.update(users).set({ blockedAt: null }).where(eq(users.id, person.userId));
    await removeMember(t.db, admin.id, orgId, person.userId, { pubsub: t.adapters.pubsub });
    expect(await post(p, incident())).toBe(403);
    await joinByInvitation(t, owner, orgId, email, { as: member });
    expect(await post(p, incident())).toBe(403);
    expect(await list()).toEqual(empty);
    expect(await t.db.select().from(orbitRecords).where(eq(orbitRecords.area, "monitor"))).toHaveLength(2);
  } finally {
    await t.close();
  }
}, 90000);
