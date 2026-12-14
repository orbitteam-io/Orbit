import { and, type Database, desc, eq, gte, inArray, schema, sql } from "@cyryx-orbit/db";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  recordAudit,
  requireChangePermission,
  requirePermission,
  sha256,
  TooManyError,
  ValidationError,
} from "@cyryx-orbit/engine";
import { z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, requireSession } from "./context";
import { enabledSurfaces, pilotEnabled } from "./master-flags";
import { catalogue } from "./reviewed-processes";

const { auditLog: a, organizationMembers: members, organizations: orgs, orbitRecords: rows } = schema;
const endpoint = "/organizations/:orgId/master/governance";
const adminAction = z.discriminatedUnion("op", [
  z.object({ op: z.literal("export"), format: z.literal("otlp-json"), reviewed: z.literal(true) }).strict(),
  z
    .object({
      op: z.enum(["withdraw", "restore"]),
      ref: z.string().min(1).max(64),
      version: z.number().int().min(0),
      reviewed: z.literal(true),
    })
    .strict(),
]);
const events = [
  "team.create",
  "team.edit",
  "team.review",
  "team.restore",
  "team.deliver",
  "team.claim",
  "team.download",
  "team.propose",
  "team.rule",
  "agent.template_reported",
  "agent.process_installed",
  "catalogue.withdraw",
  "catalogue.restore",
  "gateway.provider_denied",
  "dining.reviewed",
  "dining.slots_verified",
  "dining.confirmed",
  "dining.cancelled",
  "dining.unknown",
  "dining.test_event_synced",
  "scim.enrolled",
  "scim.deleted",
  "scim.deactivated",
  "scim.restored",
  "commerce_demo.quoted",
  "commerce_demo.confirmed",
  "commerce_demo.verified",
  "commerce_demo.pending",
  "commerce_demo.cancelled",
  "commerce_demo.refunded",
] as const;
type Count = { action: string; count: number };
const week = 7 * 24 * 3600 * 1000;
async function counts(tx: Database, orgId: string, now: Date) {
  return tx
    .select({ action: a.action, count: sql<number>`count(*)::int` })
    .from(a)
    .where(
      and(
        eq(a.orgId, orgId),
        inArray(a.action, events),
        gte(a.createdAt, new Date(now.getTime() - week)),
        sql`${a.createdAt} <= ${now.toISOString()}::timestamptz`,
      ),
    )
    .groupBy(a.action)
    .orderBy(a.action);
}

/** Logs export is opt-in and entirely local. Only approved event codes and totals. */
export function usageLog(values: Count[], now: Date) {
  const permitted = new Set<string>(events);
  return {
    resourceLogs: [
      {
        resource: { attributes: [{ key: "service.name", value: { stringValue: "orbit-pilot" } }] },
        scopeLogs: [
          {
            scope: { name: "orbit.governance" },
            logRecords: values
              .filter((v) => permitted.has(v.action) && Number.isSafeInteger(v.count) && v.count > 0)
              .map((v) => ({
                timeUnixNano: (BigInt(now.getTime()) * 1000000n).toString(),
                severityNumber: 9,
                body: { stringValue: v.action },
                attributes: [
                  { key: "orbit.window.days", value: { intValue: "7" } },
                  { key: "orbit.event.count", value: { intValue: String(v.count) } },
                ],
              })),
          },
        ],
      },
    ],
  };
}
async function policyOf(tx: Database, orgId: string) {
  const data = await tx
    .select({ key: rows.key, version: rows.version, data: rows.data })
    .from(rows)
    .where(and(eq(rows.orgId, orgId), eq(rows.area, "catalogue-policy")));
  return new Map(
    data.map((row) => [
      row.key,
      { version: row.version, withdrawn: !z.object({ withdrawn: z.literal(false) }).safeParse(row.data).success },
    ]),
  );
}

export async function visibleCatalogue(tx: Database, orgId: string) {
  const policies = await policyOf(tx, orgId);
  return catalogue().filter((t) => !policies.get(t.ref)?.withdrawn);
}

/** Use the very same workspace lock as the installer, including the first withdrawal. */
export async function lockTemplate(tx: Database, orgId: string, ref: string) {
  const [found] = await tx.select({ id: orgs.id }).from(orgs).where(eq(orgs.id, orgId)).for("update");
  if (!found) throw new NotFoundError();
  const item = catalogue().find((t) => t.ref === ref);
  const state = (await policyOf(tx, orgId)).get(ref);
  if (!item || state?.withdrawn) throw new NotFoundError("Copy unavailable");
  return { item, version: state?.version ?? 0 };
}

export function governanceRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use(endpoint, requireSession(deps.auth));
  app.use(endpoint, async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    if (
      !(await deps.adapters.rateLimiter.consume("pilot-governance:" + c.get("user").id, { limit: 80, windowMs: 60000 }))
        .allowed
    )
      throw new TooManyError("Too many requests");
    await next();
  });
  async function authorize(tx: Database, orgId: string, actor: string, write = false) {
    if (!z.uuid().safeParse(orgId).success) throw new NotFoundError();
    const [member] = await tx
      .select({ external: members.outsideOf })
      .from(members)
      .where(and(eq(members.orgId, orgId), eq(members.userId, actor)))
      .for("share");
    if (!member || member.external !== null) throw new ForbiddenError();
    if (write) await requireChangePermission(tx, actor, orgId, "administrator");
    else await requirePermission(tx, actor, orgId, "administrator");
  }
  app.get(endpoint, async (c) => {
    const orgId = c.req.param("orgId"),
      actor = c.get("user").id;
    const payload = await deps.db.transaction(async (tx) => {
      await authorize(tx, orgId, actor);
      const now = new Date();
      const states = await policyOf(tx, orgId);
      const reports = await tx
        .select({ ref: sql<string>`${a.details}->>'template'`, n: sql<number>`count(*)::int` })
        .from(a)
        .where(
          and(
            eq(a.orgId, orgId),
            eq(a.action, "agent.template_reported"),
            gte(a.createdAt, new Date(now.getTime() - week)),
          ),
        )
        .groupBy(sql`${a.details}->>'template'`);
      const [holds] = await tx
        .select({
          n: sql<number>`count(*)::int`,
          amount: sql<string>`coalesce(sum((${rows.data}->>'held')::numeric),0)`,
        })
        .from(rows)
        .where(and(eq(rows.orgId, orgId), eq(rows.area, "stretch-budget")));
      const recent = await tx
        .select({ id: a.id, action: a.action, at: a.createdAt })
        .from(a)
        .where(
          and(
            eq(a.orgId, orgId),
            inArray(a.action, [
              "catalogue.withdraw",
              "catalogue.restore",
              "governance.export",
              "gateway.provider_denied",
            ]),
          ),
        )
        .orderBy(desc(a.id))
        .limit(10);
      return {
        at: now.toISOString(),
        restricted: deps.config.ORBIT_PILOT_WORKSPACES !== undefined,
        providers: deps.config.ORBIT_MODEL_PROVIDERS ?? null,
        taskLimitCents: deps.config.ORBIT_TASK_BUDGET_CENTS ?? null,
        heldTasks: holds?.n ?? 0,
        heldUsd: Number(holds?.amount ?? 0) / 1e9,
        surfaces: enabledSurfaces(deps.config),
        privateProfile: deps.config.ORBIT_LOCAL_PROFILE === "private",
        monitor: pilotEnabled(deps.config, "monitor") && deps.config.ORBIT_LOCAL_PROFILE !== "private",
        events: await counts(tx, orgId, now),
        recent: recent.map(({ id, action, at }) => ({ id: sha256(orgId + "/governance/" + id), action, at })),
        templates: pilotEnabled(deps.config, "growth")
          ? catalogue().map((t) => ({
              ref: t.ref,
              name: t.name,
              version: states.get(t.ref)?.version ?? 0,
              withdrawn: states.get(t.ref)?.withdrawn ?? false,
              reports: reports.find((r) => r.ref === t.ref)?.n ?? 0,
            }))
          : [],
      };
    });
    return c.json(payload);
  });
  app.post(endpoint, async (c) => {
    const orgId = c.req.param("orgId"),
      actor = c.get("user").id;
    const parsed = adminAction.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) throw new ValidationError("Invalid governance decision");
    const input = parsed.data;
    const result = await deps.db.transaction(async (tx) => {
      if (!z.uuid().safeParse(orgId).success) throw new NotFoundError();
      if (input.op !== "export") await tx.select({ id: orgs.id }).from(orgs).where(eq(orgs.id, orgId)).for("update");
      await authorize(tx, orgId, actor, true);
      if (input.op === "export") {
        const now = new Date();
        const payload = usageLog(await counts(tx, orgId, now), now);
        await recordAudit(tx, {
          orgId,
          actor: { type: "person", id: actor },
          action: "governance.export",
          target: { type: "aggregate_log", id: null },
        });
        return payload;
      }
      if (!pilotEnabled(deps.config, "growth") || !catalogue().some((t) => t.ref === input.ref))
        throw new NotFoundError();
      const previous = (await policyOf(tx, orgId)).get(input.ref) ?? { version: 0, withdrawn: false };
      const withdrawn = input.op === "withdraw";
      if (input.version !== previous.version || withdrawn === previous.withdrawn)
        throw new ConflictError("Review the current catalogue again", "catalogue.version");
      const change = { data: { withdrawn }, version: previous.version + 1, updatedAt: new Date(), ownerId: actor };
      await tx
        .insert(rows)
        .values({ orgId, area: "catalogue-policy", key: input.ref, ...change })
        .onConflictDoUpdate({ target: [rows.orgId, rows.area, rows.key], set: change });
      await recordAudit(tx, {
        orgId,
        actor: { type: "person", id: actor },
        action: "catalogue." + input.op,
        target: { type: "template", id: input.ref },
        details: { version: change.version },
      });
      return { withdrawn, version: change.version };
    });
    return c.json(result);
  });
  return app;
}
