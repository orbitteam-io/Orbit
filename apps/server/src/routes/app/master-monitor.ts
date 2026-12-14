import { and, type Database, desc, eq, inArray, isNull, schema } from "@cyryx-orbit/db";
import { can, ForbiddenError, getMembership, requirePermission, workRefusal } from "@cyryx-orbit/engine";
import { OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { type AppDeps, createAppRouter, requireSession } from "./context";
import { pilotEnabled, pilotWorkspace } from "./master-flags";
import { bindingKey, monitorEvent, monitorInstallations, receipt } from "./master-monitor-domain";

const { organizationMembers: members, organizations, users, orbitRecords: rows } = schema;
const area = "monitor";
const endpoint = "/organizations/:orgId/master/monitor";
const enabled = (deps: AppDeps, orgId: string) =>
  deps.config.ORBIT_LOCAL_PROFILE !== "private" &&
  pilotEnabled(deps.config, "monitor") &&
  pilotWorkspace(deps.config, orgId);

// Keep a concurrent leave, account block or workspace suspension from crossing the admission check.
async function internalMembers(tx: Database, orgId: string, ids: string[]) {
  const people = await tx
    .select({ userId: members.userId, since: members.createdAt })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .innerJoin(organizations, eq(organizations.id, members.orgId))
    .where(
      and(
        eq(members.orgId, orgId),
        inArray(members.userId, ids),
        isNull(members.outsideOf),
        isNull(users.blockedAt),
        isNull(users.deletionDueAt),
      ),
    )
    .for("share");
  return new Map(people.map((p) => [p.userId, p.since.getTime()]));
}

// Inbound only. Signed payloads are projected to fixed event codes and blinded references.
// This endpoint has no session fallback, agent dispatch, tool calls or outbound requests.
export function monitorWebhookRoutes(deps: AppDeps) {
  const app = new OpenAPIHono();
  app.use("/*", bodyLimit({ maxSize: 128 * 1024 }));
  app.post("/:installation", async (c) => {
    c.header("Cache-Control", "no-store");
    const i = monitorInstallations(deps.config.ORBIT_MONITOR_INSTALLATIONS).find(
      (x) => x.id === c.req.param("installation"),
    );
    if (!i || !enabled(deps, i.orgId)) return c.body(null, 404);
    if (c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
      return c.body(null, 415);
    const raw = new Uint8Array(await c.req.arrayBuffer());
    const event = monitorEvent(deps.config.ORBIT_SECRET, i, raw, c.req.raw.headers);
    if (event === null) return c.body(null, 403);
    // A valid but automated or unmapped event must not cause retries or disable the subscription.
    if (event === undefined) return c.body(null, 204);
    if (
      !(await deps.adapters.rateLimiter.consume("pilot-monitor-in:" + i.id, { limit: 200, windowMs: 60_000 })).allowed
    )
      return c.body(null, 429);
    const { orgId } = i;
    const { binding, key, data } = event;
    const { userId } = binding;
    const accepted = await deps.db.transaction(async (tx) => {
      const people = await internalMembers(tx, orgId, [userId]);
      if (people.get(userId) !== Date.parse(binding.memberSince)) return false;
      const member = await getMembership(tx, userId, orgId);
      if (!member || !can(member, "read") || workRefusal(member.standing) || Date.parse(i.expiresAt) <= Date.now())
        return false;
      const ownerId = bindingKey(deps.config.ORBIT_SECRET, i, binding);
      await tx.insert(rows).values({ orgId, area, key, ownerId, data }).onConflictDoNothing();
      return true;
    });
    return c.body(null, accepted ? 204 : 403);
  });
  return app;
}

export function monitorRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use(endpoint, requireSession(deps.auth));
  app.get(endpoint, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const orgId = c.req.param("orgId").toLowerCase();
    if (!z.uuid().safeParse(orgId).success || !enabled(deps, orgId)) return c.body(null, 404);
    const actor = c.get("user").id;
    if (
      !(await deps.adapters.rateLimiter.consume("pilot-monitor-read:" + actor, { limit: 80, windowMs: 60_000 })).allowed
    )
      return c.body(null, 429);
    const payload = await deps.db.transaction(async (tx) => {
      const installations = monitorInstallations(deps.config.ORBIT_MONITOR_INSTALLATIONS).filter(
        (i) => i.orgId === orgId,
      );
      const ids = installations.flatMap((i) => i.bindings.map((b) => b.userId));
      const people = await internalMembers(tx, orgId, [actor, ...ids]);
      if (!people.has(actor)) throw new ForbiddenError();
      await requirePermission(tx, actor, orgId, "administrator");
      const owners = new Map<string, string>();
      for (const i of installations) {
        for (const b of i.bindings) {
          if (people.get(b.userId) === Date.parse(b.memberSince))
            owners.set(bindingKey(deps.config.ORBIT_SECRET, i, b), i.provider);
        }
      }
      if (!owners.size) return { providers: [], events: [] };
      const providers = [...new Set(owners.values())];
      const recent = await tx
        .select({ id: rows.key, owner: rows.ownerId, data: rows.data, receivedAt: rows.createdAt })
        .from(rows)
        .where(and(eq(rows.orgId, orgId), eq(rows.area, area), inArray(rows.ownerId, [...owners.keys()])))
        .orderBy(desc(rows.createdAt), desc(rows.key))
        .limit(50);
      const events = recent.flatMap((row) => {
        const stored = receipt.safeParse(row.data);
        if (!stored.success || !/^[a-f0-9]{64}$/.test(row.id) || owners.get(row.owner) !== stored.data.provider)
          return [];
        return [{ id: row.id, ...stored.data, receivedAt: row.receivedAt.toISOString() }];
      });
      return { providers, events };
    });
    return c.json(payload);
  });
  return app;
}
