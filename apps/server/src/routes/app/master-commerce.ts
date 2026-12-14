import { hkdfSync } from "node:crypto";
import { and, eq, schema } from "@cyryx-orbit/db";
import {
  can,
  closedRefusal,
  ForbiddenError,
  recordAudit,
  requirePermission,
  sha256,
  TooManyError,
  workRefusal,
} from "@cyryx-orbit/engine";
import { createRoute } from "@hono/zod-openapi";
import { type AppDeps, body, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";
import {
  applyCommerce,
  type CommerceAction,
  commerceAction,
  commerceState,
  commerceView,
  emptyCommerce,
} from "./master-commerce-domain";

const { orbitRecords: records, organizationMembers: members, organizations: orgs } = schema;
const base = {
  path: "/organizations/{orgId}/master/commerce",
  security,
  tags: ["Travel and shopping simulator"],
  responses: { 200: json(commerceState), ...errors },
};

export function commerceRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  const middleware = "/organizations/:orgId/master/commerce";
  const key = Buffer.from(hkdfSync("sha256", deps.config.ORBIT_SECRET, "orbit-labs", "commerce-simulator-only/v1", 32));
  app.use(middleware, requireSession(deps.auth));
  app.use(middleware, async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    const rate = await deps.adapters.rateLimiter.consume("commerce-demo:" + c.get("user").id, {
      limit: 120,
      windowMs: 60000,
    });
    if (!rate.allowed) throw new TooManyError("Too many simulation requests");
    await next();
  });
  const run = (orgId: string, owner: string, action?: CommerceAction) =>
    deps.db.transaction(async (tx) => {
      // The current membership incarnation owns the ledger. A later invitation starts a separate simulation.
      const [member] = await tx
        .select({ outside: members.outsideOf, since: members.createdAt })
        .from(members)
        .innerJoin(orgs, eq(orgs.id, members.orgId))
        .where(and(eq(members.orgId, orgId), eq(members.userId, owner)))
        .for("share");
      if (!member || member.outside !== null) throw new ForbiddenError();
      const scope = { orgId, owner, memberSince: member.since.toISOString(), key };
      const identity = {
        orgId,
        ownerId: owner,
        area: "commerce-demo",
        key: sha256(JSON.stringify([owner, scope.memberSince])),
      };
      const match = and(
        eq(records.orgId, orgId),
        eq(records.ownerId, owner),
        eq(records.area, identity.area),
        eq(records.key, identity.key),
      );
      if (action) {
        await tx
          .insert(records)
          .values({ ...identity, data: emptyCommerce(), version: 0 })
          .onConflictDoNothing();
      }
      const query = tx.select().from(records).where(match);
      const [row] = await (action ? query.for("update") : query);
      const current = await requirePermission(tx, owner, orgId, "read");
      const writes = can(current, "approve_actions") && !workRefusal(current.standing);
      const now = Date.now();
      if (!action) return commerceView(row?.data ?? emptyCommerce(), row?.version ?? 0, scope, writes, now);
      const closed = closedRefusal(current.standing);
      if (closed) throw closed;
      if (!row || (!writes && action.op !== "verify")) throw new ForbiddenError();
      const { state, event } = applyCommerce(row.data, row.version, action, scope, now);
      if (event) {
        await tx
          .update(records)
          .set({ version: row.version + 1, data: state, updatedAt: new Date(now) })
          .where(match);
        await recordAudit(tx, {
          orgId,
          actor: { type: "person", id: owner },
          action: "commerce_demo." + event,
          target: { type: "commerce_simulation", id: null },
          details: { simulated: true },
        });
      }
      return commerceView(state, row.version + (event ? 1 : 0), scope, writes, now);
    });

  app.openapi(
    createRoute({
      ...base,
      method: "get",
      summary: "View my simulated quotes, uncertain protocol and receipts",
      request: { params: OrgParams },
    }),
    async (c) => c.json(await run(c.req.valid("param").orgId, c.get("user").id), 200),
  );
  app.openapi(
    createRoute({
      ...base,
      method: "post",
      summary: "Review a simulated offer, confirm it or reconcile a receipt without external services",
      request: { params: OrgParams, body: body(commerceAction) },
    }),
    async (c) => c.json(await run(c.req.valid("param").orgId, c.get("user").id, c.req.valid("json")), 200),
  );
  return app;
}
