import { and, desc, eq, gte, inArray, like, schema, sql } from "@cyryx-orbit/db";
import { requirePermission } from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const { agentRuns: r, agents: a, usageRecords: u, approvals: p, orbitRecords: o } = schema;
const row = z.object({
  id: z.uuid(),
  agentId: z.uuid(),
  handle: z.string(),
  status: z.string(),
  createdAt: z.string(),
  elapsedMs: z.number().nullable(),
  decisions: z.number(),
  calls: z.number(),
  partial: z.boolean(),
  recordedUsd: z.number().nullable(),
  unpriced: z.boolean(),
});
const report = z.object({
  asOf: z.string(),
  since: z.string(),
  truncated: z.boolean(),
  runs: z.array(row),
  lessons: z.object({ proposed: z.number(), approved: z.number(), reverted: z.number(), rejected: z.number() }),
});

/** The user already has view_usage. No message, input, source, target or connector credential is selected.
 * The time window is on run creation. Plan calls and externally billed services have no known invoice here. */
export function reportRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/:orgId/master/reports", requireSession(deps.auth));
  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/master/reports",
      tags: ["Usage"],
      security,
      summary: "Review recent runs, recorded model usage and learning decisions without conversation data",
      request: {
        params: OrgParams,
        query: z.object({ days: z.enum(["1", "7", "14", "30"]).optional(), agentId: z.uuid().optional() }),
      },
      responses: { 200: json(report), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { days = "7", agentId } = c.req.valid("query");
      const now = new Date(),
        since = new Date(now.valueOf() - Number(days) * 86400000);
      const actorId = c.get("user").id;
      c.header("Cache-Control", "private, no-store");
      const payload = await deps.db.transaction(async (tx) => {
        await requirePermission(tx, actorId, orgId, "view_usage");
        const rows = await tx
          .select({
            id: r.id,
            agentId: r.agentId,
            handle: a.handle,
            status: r.status,
            createdAt: r.createdAt,
            finishedAt: r.finishedAt,
          })
          .from(r)
          .innerJoin(a, and(eq(r.agentId, a.id), eq(r.orgId, a.orgId)))
          .where(and(eq(r.orgId, orgId), gte(r.createdAt, since), agentId ? eq(r.agentId, agentId) : undefined))
          .orderBy(desc(r.createdAt), desc(r.id))
          .limit(201);
        const selected = rows.slice(0, 200);
        const ids = selected.map((v) => v.id);
        const totals = ids.length
          ? await tx
              .select({
                id: u.runId,
                calls: sql<number>`count(*)::int`,
                partial: sql<boolean>`bool_or(${u.partial})`,
                unpriced: sql<boolean>`bool_or(${u.billedTo}<>'org')`,
                cost: sql<string | null>`sum(${u.costNanoUsd}) filter(where ${u.billedTo}='org')`,
              })
              .from(u)
              .where(and(eq(u.orgId, orgId), inArray(u.runId, ids)))
              .groupBy(u.runId)
          : [];
        const approvals = ids.length
          ? await tx
              .select({ id: p.runId, n: sql<number>`count(${p.decidedByUserId})::int` })
              .from(p)
              .where(and(eq(p.orgId, orgId), inArray(p.runId, ids)))
              .groupBy(p.runId)
          : [];
        const cost = new Map(totals.map((v) => [v.id, v]));
        const intervention = new Map(approvals.map((v) => [v.id, v.n]));
        const lessons = { proposed: 0, approved: 0, reverted: 0, rejected: 0 };
        const state = sql<string>`${o.data}->>'decision'`;
        const decisions = await tx
          .select({ state, n: sql<number>`count(*)::int` })
          .from(o)
          .where(
            and(
              eq(o.orgId, orgId),
              eq(o.area, "team"),
              like(o.key, agentId ? `rule:${agentId}:%` : "rule:%"),
              gte(o.createdAt, since),
            ),
          )
          .groupBy(state);
        for (const item of decisions)
          if (Object.hasOwn(lessons, item.state)) lessons[item.state as keyof typeof lessons] = item.n;
        return {
          asOf: now.toISOString(),
          since: since.toISOString(),
          truncated: rows.length > 200,
          lessons,
          runs: selected.map((v) => {
            const item = cost.get(v.id);
            return {
              id: v.id,
              agentId: v.agentId,
              handle: v.handle,
              status: v.status,
              createdAt: v.createdAt.toISOString(),
              elapsedMs: v.finishedAt ? Math.max(0, v.finishedAt.getTime() - v.createdAt.getTime()) : null,
              decisions: intervention.get(v.id) ?? 0,
              calls: item?.calls ?? 0,
              partial: item?.partial ?? false,
              recordedUsd: item?.cost == null ? null : Number(item.cost) / 1e9,
              unpriced: item?.unpriced ?? true,
            };
          }),
        };
      });
      return c.json(payload, 200);
    },
  );
  return app;
}
