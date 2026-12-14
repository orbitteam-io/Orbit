import { and, type Database, desc, eq, schema, sql } from "@cyryx-orbit/db";
import {
  ConflictError,
  cancelRun,
  ForbiddenError,
  getMessage,
  listDms,
  NotFoundError,
  openDm,
  postPersonMessage,
  requireChannelAccess,
  requirePermission,
  sentWithClientId,
  sha256,
  TooManyError,
  ValidationError,
} from "@cyryx-orbit/engine";
import { z } from "@hono/zod-openapi";
import { type AppDeps, type createAppRouter, requireSession } from "./context";
import { pilotEnabled } from "./master-flags";

const route = "/organizations/:orgId/master/rounds";
const area = "desk-round";
const { orbitRecords: records, organizationMembers: members, agentRuns: r, agentRunSteps: s } = schema;
const stop = z.strictObject({ op: z.literal("stop"), id: z.uuid(), agentId: z.uuid(), runId: z.uuid() });
const part = z.strictObject({ agentId: z.uuid(), text: z.string().trim().min(1).max(8000) });
const input = z
  .strictObject({ id: z.uuid(), tasks: z.array(part).min(2).max(4) })
  .refine((x) => new Set(x.tasks.map((t) => t.agentId.toLowerCase())).size === x.tasks.length);
type Round = { since: string; digest: string; agents: string[]; posts: Record<string, string> };
type Authorize = (tx: Database, org: string, user: string, id: string, write: boolean) => Promise<unknown>;
const scope = (org: string, user: string) =>
  and(eq(records.orgId, org), eq(records.area, area), eq(records.ownerId, user));
const item = (org: string, user: string, id: string) => and(scope(org, user), eq(records.key, id));
const claim = (id: string, agent: string) => "round-" + sha256(id + "/" + agent).slice(0, 54);

async function joined(db: Database, org: string, user: string) {
  await requirePermission(db, user, org, "read");
  const [member] = await db
    .select({ since: members.createdAt, outside: members.outsideOf })
    .from(members)
    .where(and(eq(members.orgId, org), eq(members.userId, user)));
  if (!member || member.outside !== null) throw new ForbiddenError();
  return member.since.toISOString();
}

// The index contains references and a request hash only. Messages, retention and approvals stay with each DM.
export function mountRounds(app: ReturnType<typeof createAppRouter>, deps: AppDeps, authorize: Authorize) {
  const { db, adapters } = deps;
  app.use(route, requireSession(deps.auth));
  app.use(route, async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    if (!z.uuid().safeParse(c.req.param("orgId")).success) throw new NotFoundError();
    if (!(await adapters.rateLimiter.consume("rounds:" + c.get("user").id, { limit: 60, windowMs: 60000 })).allowed)
      throw new TooManyError("Refresh later");
    await next();
  });
  app.post(route, async (c) => {
    const org = c.req.param("orgId"),
      user = c.get("user").id;
    const raw = await c.req.json().catch(() => null);
    const halt = stop.safeParse(raw);
    if (halt.success) {
      const { id, agentId, runId } = halt.data;
      const since = await joined(db, org, user);
      const [row] = await db
        .select()
        .from(records)
        .where(item(org, user, id));
      const data = row?.data as Round | undefined;
      const trigger = data?.posts[agentId];
      if (!data || data.since !== since || !trigger) throw new NotFoundError();
      await db.transaction((tx) => authorize(tx, org, user, agentId, false));
      const [run] = await db
        .select({ channel: r.channelId })
        .from(r)
        .where(and(eq(r.orgId, org), eq(r.agentId, agentId), eq(r.id, runId), eq(r.triggerMessageId, trigger)));
      if (!run) throw new NotFoundError();
      await requireChannelAccess(db, user, org, run.channel);
      const result = await cancelRun({ db, pubsub: adapters.pubsub }, user, org, runId, { chain: false });
      return c.json({ id: result.id, status: result.status });
    }
    const parsed = input.safeParse(raw);
    if (!parsed.success) throw new ValidationError("Choose two to four different Orbis and review each task.");
    const { id, tasks } = parsed.data;
    const agents = tasks.map((task) => task.agentId);
    const digest = sha256(JSON.stringify(tasks));
    const since = await joined(db, org, user);
    const index = await db.transaction(async (tx) => {
      // Authorize the entire set before opening even the first DM. Lock in deterministic order.
      for (const a of [...agents].sort()) await authorize(tx, org, user, a, true);
      const data: Round = { since, digest, agents, posts: {} };
      await tx.insert(records).values({ orgId: org, ownerId: user, key: id, area, data }).onConflictDoNothing();
      const [row] = await tx
        .select()
        .from(records)
        .where(item(org, user, id))
        .for("update");
      if (!row) throw new ConflictError("Unavailable request");
      const stored = row.data as Round;
      if (stored.digest !== digest || stored.since !== since || Date.now() - row.createdAt.getTime() > 86400000)
        throw new ConflictError("Changed or expired request");
      return stored;
    });
    // Each claim is stable across lost responses and competing retries. No model output is auto-forwarded.
    const results = await Promise.allSettled(
      tasks.map(async ({ agentId, text }) => {
        if (index.posts[agentId]) return;
        const key = claim(id, agentId);
        const existing = await sentWithClientId(db, org, user, key);
        if (!existing && !(await adapters.rateLimiter.consume("post:" + user, { limit: 30, windowMs: 10000 })).allowed)
          throw new TooManyError("Try again later");
        const channel = await openDm(db, user, org, { agentId }, { pubsub: adapters.pubsub });
        const msg =
          existing ??
          (await postPersonMessage(
            { db, pubsub: adapters.pubsub, judge: deps.extras?.context?.judge, talker: deps.extras?.talker },
            user,
            org,
            channel.id,
            { body: text, clientId: key, origin: "app" },
          ));
        if (msg.channelId !== channel.id || msg.body !== text) throw new ConflictError("Task changed");
        await db.transaction(async (tx) => {
          const [row] = await tx
            .select()
            .from(records)
            .where(item(org, user, id))
            .for("update");
          if (!row) throw new NotFoundError();
          const data = row.data as Round;
          data.posts[agentId] = msg.id;
          await tx
            .update(records)
            .set({ data, version: row.version + 1, updatedAt: new Date() })
            .where(item(org, user, id));
        });
      }),
    );
    deps.wakeWorkers?.();
    const complete = results.every((x) => x.status === "fulfilled");
    return c.json({ id, complete }, complete ? 201 : 202);
  });
  app.get(route, async (c) => {
    const org = c.req.param("orgId"),
      user = c.get("user").id;
    const since = await joined(db, org, user);
    const id = c.req.query("id");
    if (id === undefined) {
      const rows = await db.select().from(records).where(scope(org, user)).orderBy(desc(records.createdAt)).limit(20);
      return c.json({
        history: rows.flatMap((x) => ((x.data as Round).since === since ? [{ id: x.key, at: x.createdAt }] : [])),
      });
    }
    if (!z.uuid().safeParse(id).success) throw new NotFoundError();
    const [row] = await db
      .select()
      .from(records)
      .where(item(org, user, id));
    if (!row || (row.data as Round).since !== since) throw new NotFoundError();
    const data = row.data as Round;
    const allowed =
      pilotEnabled(deps.config, "reports") &&
      (await requirePermission(db, user, org, "read")).permissions.has("view_usage");
    const dms = await listDms(db, user, org);
    const tasks = await Promise.all(
      data.agents.map(async (agentId) => {
        await db.transaction((tx) => authorize(tx, org, user, agentId, false));
        const messageId = data.posts[agentId];
        if (!messageId) return { agentId, status: "unconfirmed" };
        const dm = dms.find((x) => x.with.type === "agent" && x.with.id === agentId);
        if (!dm) throw new NotFoundError();
        await requireChannelAccess(db, user, org, dm.channelId);
        const original = await getMessage(db, org, messageId);
        if (!original || original.channelId !== dm.channelId || original.deletedAt || original.authorUserId !== user)
          return { agentId, status: "unavailable" };
        const [run] = await db
          .select({ id: r.id, status: r.status, reply: r.replyMessageId })
          .from(r)
          .where(
            and(
              eq(r.orgId, org),
              eq(r.channelId, dm.channelId),
              eq(r.agentId, agentId),
              eq(r.triggerMessageId, messageId),
            ),
          )
          .orderBy(desc(r.createdAt), desc(r.id))
          .limit(1);
        if (!run) return { agentId, status: "sent", text: original.body };
        const reply = run.reply ? await getMessage(db, org, run.reply) : null;
        const steps = await db
          .select({ kind: s.kind, seq: s.seq, at: s.createdAt })
          .from(s)
          .where(and(eq(s.orgId, org), eq(s.runId, run.id)))
          .orderBy(desc(s.seq))
          .limit(20);
        const body =
          run.status === "done" &&
          reply &&
          reply.channelId === dm.channelId &&
          !reply.deletedAt &&
          reply.authorAgentId === agentId &&
          reply.agentRunId === run.id
            ? reply.body
            : null;
        const u = schema.usageRecords;
        const [usage] = allowed
          ? await db
              .select({
                calls: sql<number>`count(*)::int`,
                incomplete: sql<boolean>`bool_or(${u.partial} or ${u.billedTo}<>'org')`,
                cost: sql<string | null>`sum(${u.costNanoUsd}) filter(where ${u.billedTo}='org')`,
              })
              .from(u)
              .where(and(eq(u.orgId, org), eq(u.runId, run.id)))
          : [];
        return {
          agentId,
          runId: run.id,
          status: run.status,
          text: original.body,
          body,
          steps: steps.reverse(),
          ...(usage?.calls ? { usage } : {}),
        };
      }),
    );
    return c.json({ id, at: row.createdAt, tasks });
  });
}
