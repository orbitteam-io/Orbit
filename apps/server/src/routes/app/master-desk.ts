import { and, type Database, desc, eq, schema } from "@cyryx-orbit/db";
import {
  ConflictError,
  listDms,
  listMessages,
  NotFoundError,
  openDm,
  postPersonMessage,
  TooManyError,
  ValidationError,
} from "@cyryx-orbit/engine";
import { z } from "@hono/zod-openapi";
import { type AppDeps, type createAppRouter, requireSession } from "./context";

const submission = z.strictObject({ requestId: z.uuid(), body: z.string().trim().min(1).max(8000) });
const { agentRuns: r, agentRunSteps: s } = schema;
const path = "/organizations/:orgId/master/team/:agentId/desk";
type Authorize = (db: Database, org: string, user: string, agent: string) => Promise<unknown>;

/** The work view is another client of the same DM. No second queue, prompt forwarding or approval bypass. */
export function mountDesk(app: ReturnType<typeof createAppRouter>, deps: AppDeps, authorize: Authorize) {
  const { db, adapters } = deps;
  app.use(path, requireSession(deps.auth));
  app.use(path, async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    const { orgId, agentId } = c.req.param();
    if (!z.uuid().safeParse(orgId).success || !z.uuid().safeParse(agentId).success) throw new NotFoundError();
    const uid = c.get("user").id;
    if (!(await adapters.rateLimiter.consume("desk:" + uid, { limit: 100, windowMs: 60000 })).allowed)
      throw new TooManyError("Try again shortly");
    await db.transaction(async (tx) => {
      await authorize(tx, orgId, uid, agentId);
    });
    await next();
  });
  app.get(path, async (c) => {
    const { orgId, agentId } = c.req.param();
    const uid = c.get("user").id;
    const dm = (await listDms(db, uid, orgId)).find((d) => d.with.type === "agent" && d.with.id === agentId);
    if (!dm) return c.json({ messages: [], run: null });
    const messages = await listMessages(db, uid, orgId, dm.channelId, { limit: 30 });
    const [run] = await db
      .select({
        id: r.id,
        status: r.status,
        trigger: r.triggerMessageId,
        reply: r.replyMessageId,
        createdAt: r.createdAt,
      })
      .from(r)
      .where(and(eq(r.orgId, orgId), eq(r.channelId, dm.channelId), eq(r.agentId, agentId)))
      .orderBy(desc(r.createdAt), desc(r.id))
      .limit(1);
    const steps = run
      ? await db
          .select({ kind: s.kind, seq: s.seq, at: s.createdAt })
          .from(s)
          .where(and(eq(s.orgId, orgId), eq(s.runId, run.id)))
          .orderBy(desc(s.seq))
          .limit(24)
      : [];
    // Deliberately exclude tool arguments, raw outputs, internal instructions and approval material.
    const visible = messages.flatMap((m) => {
      const mine = m.author.type === "person" && m.author.id === uid;
      if (!mine && !(m.author.type === "agent" && m.author.id === agentId)) return [];
      const files = Array.isArray(m.meta.artifacts)
        ? m.meta.artifacts.flatMap((item) => {
            const file = z.object({ title: z.string().min(1).max(512) }).safeParse(item);
            return file.success ? [file.data.title] : [];
          })
        : [];
      return [{ id: m.id, mine, body: m.body, at: m.createdAt, files, runId: m.agentRunId }];
    });
    return c.json({ messages: visible, run: run ? { ...run, steps: steps.reverse() } : null });
  });
  app.post(path, async (c) => {
    const { orgId, agentId } = c.req.param();
    const uid = c.get("user").id;
    const input = submission.safeParse(await c.req.json().catch(() => null));
    if (!input.success) throw new ValidationError("Check your request.");
    const { requestId, body } = input.data;
    if (!(await adapters.rateLimiter.consume("post:" + uid, { limit: 30, windowMs: 10000 })).allowed)
      throw new TooManyError("Slow down");
    const channel = await openDm(db, uid, orgId, { agentId }, { pubsub: adapters.pubsub });
    const message = await postPersonMessage(
      { db, pubsub: adapters.pubsub, judge: deps.extras?.context?.judge, talker: deps.extras?.talker },
      uid,
      orgId,
      channel.id,
      { body, clientId: "desk-" + requestId, origin: "app" },
    );
    if (message.channelId !== channel.id || message.body !== body)
      throw new ConflictError("Request changed. Check your conversation.");
    deps.wakeWorkers?.();
    return c.json({ id: message.id, notice: !!message.notices?.length }, 201);
  });
}
