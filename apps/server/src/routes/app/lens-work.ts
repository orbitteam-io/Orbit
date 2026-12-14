import { and, desc, eq, schema } from "@cyryx-orbit/db";
import {
  ConflictError,
  cancelRun,
  getMessage,
  lensTaskDestination,
  listDms,
  NotFoundError,
  openDm,
  postPersonMessage,
  requireChannelAccess,
  sentWithClientId,
  TooManyError,
  untrustedBlock,
  ValidationError,
} from "@cyryx-orbit/engine";
import { z } from "@hono/zod-openapi";
import type { AppDeps } from "./context";
import { enabledSurfaces, pilotWorkspace } from "./master-flags";
import { authorized as authorizeTeam } from "./master-team";

const identity = { target: z.string().regex(/^[0-9a-f]{64}$/), requestId: z.uuid() };
export const Work = z.discriminatedUnion("mode", [
  z.strictObject({
    ...identity,
    mode: z.literal("delegate"),
    instruction: z.string().trim().min(1).max(2000),
    evidence: z.string().trim().max(5500),
  }),
  z.strictObject({ ...identity, mode: z.literal("progress") }),
  z.strictObject({ ...identity, mode: z.literal("stop"), runId: z.uuid() }),
]);
export const WorkResult = z.object({
  status: z.string(),
  runId: z.uuid().optional(),
  answer: z.string().optional(),
  steps: z.number().optional(),
});

export const canDelegate = (deps: AppDeps, org: string) =>
  enabledSurfaces(deps.config).includes("desk") && pilotWorkspace(deps.config, org);

// The read-only review is never itself a work request. Only explicit, reviewed text enters the DM.
// Authorize again on every call, including polling and canceling. Never return another run's output.
export async function lensWork(
  deps: AppDeps,
  user: string,
  org: string,
  input: z.infer<typeof Work>,
): Promise<z.infer<typeof WorkResult>> {
  if (!canDelegate(deps, org)) throw new NotFoundError();
  const { db, adapters } = deps;
  const clientId = "lens-" + input.requestId.toLowerCase();
  const original = await sentWithClientId(db, org, user, clientId);
  // Once sent, progress and cancellation must survive a disconnected or full plan.
  // Bind to the original private message and still check current team and channel access.
  const savedAgent = original?.meta.lensAgent;
  if (original && original.meta.lensTarget !== undefined && original.meta.lensTarget !== input.target)
    throw new NotFoundError();
  const destination =
    input.mode !== "delegate" && typeof savedAgent === "string" && original?.meta.lensTarget === input.target
      ? { agentId: savedAgent, lensPlan: undefined }
      : await lensTaskDestination(
          db,
          user,
          org,
          input.target,
          deps.config.ORBIT_MODEL_PROVIDERS,
          deps.extras?.sandbox?.machines?.hub,
        );
  const { agentId, lensPlan } = destination;
  await db.transaction((tx) => authorizeTeam(tx, org, user, agentId, input.mode === "delegate"));
  if (input.mode === "delegate") {
    const body =
      input.instruction +
      (input.evidence ? "\n\n" + untrustedBlock("Orbit Lens reviewed context", input.evidence) : "");
    if (body.length > 8000) throw new ValidationError("Shorten the task context.");
    if (!original && !(await adapters.rateLimiter.consume("post:" + user, { limit: 30, windowMs: 10000 })).allowed)
      throw new TooManyError("Try later.");
    const dm = await openDm(db, user, org, { agentId }, { pubsub: adapters.pubsub });
    const message =
      original ??
      (await postPersonMessage(
        { db, pubsub: adapters.pubsub, judge: deps.extras?.context?.judge, talker: deps.extras?.talker },
        user,
        org,
        dm.id,
        {
          body,
          clientId,
          origin: "app",
          meta: { lensAgent: agentId, lensTarget: input.target, ...(lensPlan ? { lensPlan } : {}) },
        },
      ));
    if (message.channelId !== dm.id || message.body !== body || original?.deletedAt)
      throw new ConflictError("Task changed. Check your direct messages.");
    deps.wakeWorkers?.();
    return { status: "sent" };
  }
  if (!original || original.deletedAt || original.authorUserId !== user) throw new NotFoundError();
  const dm = (await listDms(db, user, org)).find(
    (x) => x.with.type === "agent" && x.with.id === agentId && x.channelId === original.channelId,
  );
  if (!dm) throw new NotFoundError();
  await requireChannelAccess(db, user, org, dm.channelId);
  const r = schema.agentRuns,
    s = schema.agentRunSteps;
  const [run] = await db
    .select({ id: r.id, status: r.status, reply: r.replyMessageId })
    .from(r)
    .where(
      and(eq(r.orgId, org), eq(r.agentId, agentId), eq(r.channelId, dm.channelId), eq(r.triggerMessageId, original.id)),
    );
  if (input.mode === "stop") {
    if (!run || run.id !== input.runId) throw new NotFoundError();
    const result = await cancelRun({ db, pubsub: adapters.pubsub }, user, org, run.id, { chain: false });
    return { status: result.status, runId: run.id };
  }
  if (!run) return { status: "sent" };
  const [last] = await db
    .select({ seq: s.seq })
    .from(s)
    .where(and(eq(s.orgId, org), eq(s.runId, run.id)))
    .orderBy(desc(s.seq))
    .limit(1);
  const reply = run.status === "done" && run.reply ? await getMessage(db, org, run.reply) : null;
  const answer =
    reply &&
    reply.channelId === dm.channelId &&
    reply.agentRunId === run.id &&
    reply.authorAgentId === agentId &&
    !reply.deletedAt
      ? reply.body
      : undefined;
  return { status: run.status, runId: run.id, steps: last?.seq ?? 0, ...(answer ? { answer } : {}) };
}
