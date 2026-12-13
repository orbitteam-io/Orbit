import { and, asc, type Database, desc, eq, gt, inArray, isNotNull, isNull, or, schema, sql } from "@cyryx-orbit/db";
import {
  ConflictError,
  checkConnectorTrigger,
  checkWatchable,
  ForbiddenError,
  NotFoundError,
  requireAgentDetails,
  requirePermission,
  sha256,
  sourceOf,
  ValidationError,
} from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, body, type createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";
import { pilotEnabled } from "./master-flags";

const { routines: r, routineRuns: runs, orbitRecords: records, mailWatches: watches, routineHooks: hooks } = schema;
const idPattern = /^[a-zA-Z0-9_-]{1,64}$/;
const input = z.discriminatedUnion("type", [
  z.object({ type: z.literal("status") }).strict(),
  z
    .object({
      type: z.literal("configure"),
      version: z.number().int().min(0),
      ids: z.array(z.uuid()).min(1).max(8),
      prefix: z
        .string()
        .max(24)
        .regex(/^[a-zA-Z0-9_-]*$/),
      limit: z.number().int().min(1).max(50),
    })
    .strict(),
  z.object({ type: z.enum(["pause", "resume", "check", "collect"]), version: z.number().int().min(1) }).strict(),
  z.object({ type: z.literal("dismiss"), id: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
]);
const config = z.object({
  ids: z.array(z.uuid()),
  prefix: z.string(),
  limit: z.number().int(),
  paused: z.boolean(),
  cursor: z.string(),
  last: z.string().optional(),
  finished: z.string().optional(),
});
const output = z.object({
  sources: z.array(z.object({ id: z.uuid(), name: z.string(), event: z.string(), ready: z.boolean() })),
  version: z.number().int(),
  config: config.nullable(),
  waiting: z.boolean(),
  matched: z.number(),
  more: z.boolean(),
  pending: z.array(z.object({ id: z.string(), at: z.string(), routineId: z.uuid() })),
});
type Event = Record<string, unknown>;
const obj = (v: unknown): Event => (v && typeof v === "object" && !Array.isArray(v) ? (v as Event) : {});
const rows = (input: unknown): unknown[] => (Array.isArray(input) ? input.slice(0, 50) : []);
/** Only correlate explicit keys. Neither free text, contact names nor quoted message bodies are identifiers. */
export function reviewKeys(event: Event, since: number, now: number, prefix: string) {
  const keys = new Set<string>();
  const add = (value: unknown, at: unknown) => {
    const time = typeof at === "string" ? Date.parse(at) : NaN;
    if (time > since && time <= now && typeof value === "string" && idPattern.test(value) && value.startsWith(prefix))
      keys.add(value);
  };
  if (event.type === "email.received") {
    for (const value of rows(event.messages)) {
      const m = obj(value);
      if (typeof m.subject === "string") add(/^\[orbit:([a-zA-Z0-9_-]{1,64})\](?:\s|$)/.exec(m.subject)?.[1], m.date);
    }
  } else if (event.type === "webhook.received") {
    for (const value of rows(event.calls)) {
      const call = obj(value);
      if (call.test || call.binary || call.cut || typeof call.body !== "string") continue;
      try {
        add(obj(JSON.parse(call.body)).orbit_object_id, call.at);
      } catch {
        /* Ignore an unstructured webhook. */
      }
    }
  }
  return [...keys];
}
async function eligible(tx: Database, orgId: string, userId: string, routine: typeof r.$inferSelect) {
  if (!routine.active) return false;
  try {
    await requireAgentDetails(tx, userId, orgId, routine.agentId);
    if (routine.event === "email.received") {
      const [watch] = await tx
        .select()
        .from(watches)
        .where(and(eq(watches.orgId, orgId), eq(watches.routineId, routine.id)));
      if (watch?.status !== "active") return false;
      const mailbox = await checkWatchable(tx, orgId, routine.agentId, watch.accountId, userId);
      return mailbox.status === "active";
    }
    const [hook] = await tx
      .select({ source: hooks.source, signed: hooks.secretCiphertext })
      .from(hooks)
      .where(and(eq(hooks.orgId, orgId), eq(hooks.routineId, routine.id)));
    if (!hook) return false;
    if (!hook.source) return !!hook.signed;
    const source = sourceOf(hook.source);
    if (source?.status !== "active") return false;
    const connection = await checkConnectorTrigger(tx, orgId, routine.agentId, source, userId);
    return (
      connection.status === "active" && (!connection.tokenExpiresAt || connection.tokenExpiresAt.getTime() > Date.now())
    );
  } catch (error) {
    if (error instanceof ForbiddenError || error instanceof ValidationError || error instanceof NotFoundError)
      return false;
    throw error;
  }
}

export function addReviewInbox(app: ReturnType<typeof createAppRouter>, deps: AppDeps) {
  app.use("/organizations/:orgId/master/growth/inbox", requireSession(deps.auth));
  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/master/growth/inbox",
      tags: ["Routines"],
      security,
      summary: "Combine authorized event triggers into a private review queue, without another automatic run",
      request: { params: OrgParams, body: body(input) },
      responses: { 200: json(output), ...errors },
    }),
    async (c) => {
      if (!pilotEnabled(deps.config, "growth")) throw new NotFoundError("Inbox unavailable");
      const { orgId } = c.req.valid("param"),
        userId = c.get("user").id,
        action = c.req.valid("json");
      c.header("Cache-Control", "no-store");
      const result = await deps.db.transaction(async (tx) => {
        await requirePermission(tx, userId, orgId, "manage_agents");
        const where = (area: string) =>
          and(eq(records.orgId, orgId), eq(records.ownerId, userId), eq(records.area, area));
        const key = sha256(userId);
        const [state] = await tx
          .select()
          .from(records)
          .where(and(where("growth-config"), eq(records.key, key)))
          .for("update");
        let version = state?.version ?? 0;
        if ("version" in action && version !== action.version) throw new ConflictError("Refresh the trigger settings");
        const existing = await tx
          .select()
          .from(r)
          .where(
            and(
              eq(r.orgId, orgId),
              eq(r.createdByUserId, userId),
              eq(r.triggerType, "event"),
              inArray(r.event, ["email.received", "webhook.received"]),
              isNull(r.deletedAt),
            ),
          )
          .orderBy(asc(r.id))
          .limit(50);
        const sources = await Promise.all(
          existing.map(async (routine) => ({
            id: routine.id,
            name: routine.name,
            event: routine.event ?? "",
            ready: await eligible(tx, orgId, userId, routine),
          })),
        );
        let settings = state ? config.parse(state.data) : null;
        let matched = 0,
          more = false;
        const now = new Date();
        if (action.type === "configure") {
          const ids = [...new Set(action.ids)];
          if (!ids.every((id) => sources.some((s) => s.id === id)))
            throw new ValidationError("Choose your own triggers");
          settings = { ids, prefix: action.prefix, limit: action.limit, paused: true, cursor: now.toISOString() };
        }
        const waiting = !!settings?.ids.some((id) => !sources.some((s) => s.id === id && s.ready));
        if (settings && (action.type === "pause" || action.type === "resume")) {
          if (action.type === "resume" && waiting) throw new ValidationError("Reconnect all sources first");
          settings = {
            ...settings,
            paused: action.type === "pause",
            cursor: now.toISOString(),
            last: undefined,
            finished: undefined,
          };
        }
        if (settings && (action.type === "check" || action.type === "collect")) {
          if (settings.paused) throw new ValidationError("Resume the review inbox first");
          if (waiting) {
            // Deliberately discard the outage window. Only a new explicit resume can start a fresh cursor.
            if (action.type === "collect")
              settings = { ...settings, paused: true, cursor: now.toISOString(), last: undefined, finished: undefined };
          } else {
            const done = sql<number>`floor(extract(epoch from ${runs.finishedAt})*1000)::bigint`;
            const events = await tx
              .select({ id: runs.id, event: runs.event, routineId: runs.routineId, finished: runs.finishedAt })
              .from(runs)
              .where(
                and(
                  eq(runs.orgId, orgId),
                  inArray(runs.routineId, settings.ids),
                  eq(runs.trigger, "event"),
                  inArray(runs.status, ["reported", "silent"]),
                  isNotNull(runs.finishedAt),
                  gt(runs.createdAt, new Date(settings.cursor)),
                  settings.last && settings.finished
                    ? or(
                        gt(done, Date.parse(settings.finished)),
                        and(eq(done, Date.parse(settings.finished)), gt(runs.id, settings.last)),
                      )
                    : undefined,
                ),
              )
              .orderBy(asc(done), asc(runs.id))
              .limit(settings.limit + 1);
            more = events.length > settings.limit;
            const seen = new Set<string>();
            for (const row of events.slice(0, settings.limit)) {
              for (const object of reviewKeys(
                row.event ?? {},
                Date.parse(settings.cursor),
                now.getTime(),
                settings.prefix,
              )) {
                const id = sha256(JSON.stringify([orgId, userId, object]));
                if (seen.has(id)) continue;
                seen.add(id);
                if (action.type === "collect") {
                  const added = await tx
                    .insert(records)
                    .values({
                      orgId,
                      ownerId: userId,
                      area: "growth-review",
                      key: id,
                      data: { routineId: row.routineId, pending: true },
                    })
                    .onConflictDoNothing()
                    .returning({ key: records.key });
                  if (added.length) matched++;
                } else matched++;
              }
              if (action.type === "collect") {
                settings.last = row.id;
                settings.finished = row.finished?.toISOString();
              }
            }
          }
        }
        if (settings && ["configure", "resume", "pause", "collect"].includes(action.type)) {
          version++;
          if (!state) {
            const added = await tx
              .insert(records)
              .values({ orgId, ownerId: userId, area: "growth-config", key, data: settings })
              .onConflictDoNothing()
              .returning({ key: records.key });
            if (!added.length) throw new ConflictError("Refresh the trigger settings");
          } else
            await tx
              .update(records)
              .set({ data: settings, version, updatedAt: now })
              .where(and(where("growth-config"), eq(records.key, key)));
        }
        if (action.type === "dismiss")
          await tx
            .update(records)
            .set({ data: { pending: false }, updatedAt: now })
            .where(and(where("growth-review"), eq(records.key, action.id)));
        const queue = await tx
          .select()
          .from(records)
          .where(and(where("growth-review"), sql`${records.data}->>'pending' = 'true'`))
          .orderBy(desc(records.createdAt))
          .limit(100);
        const pending = queue.flatMap((row) => {
          const item = obj(row.data);
          if (
            !item.pending ||
            typeof item.routineId !== "string" ||
            !sources.some((s) => s.id === item.routineId && s.ready)
          )
            return [];
          return [{ id: row.key, routineId: item.routineId, at: row.createdAt.toISOString() }];
        });
        return { version, config: settings, sources, waiting, matched, more, pending };
      });
      return c.json(result, 200);
    },
  );
}
