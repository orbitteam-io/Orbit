import { and, asc, type Database, desc, eq, isNotNull, isNull, lt, or, type SQL, schema, sql } from "@cyryx-orbit/db";
import {
  ConflictError,
  can,
  ForbiddenError,
  lensOptions,
  NotFoundError,
  requireChannelAccess,
  ValidationError,
} from "@cyryx-orbit/engine";
import { z } from "@hono/zod-openapi";
import type { AppDeps } from "./context";

const { orbiCalls: calls, orbiCallTurns: turns, channelMembers } = schema;
const identity = { id: z.uuid(), channelId: z.uuid() };
const cursor = z.tuple([z.iso.datetime(), z.uuid()]);
export const CallInput = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("start"),
    ...identity,
    targets: z
      .array(z.string().regex(/^[a-f0-9]{64}$/))
      .min(1)
      .max(8),
    allowApi: z.boolean(),
  }),
  z.strictObject({ op: z.enum(["end", "pulse", "delete", "read"]), ...identity }),
  z.strictObject({ op: z.literal("list"), channelId: z.uuid(), before: z.string().max(100).optional() }),
]);
const Summary = z.object({
  id: z.uuid(),
  participants: z.array(z.object({ agentId: z.uuid(), name: z.string() })),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime(),
  turnCount: z.number(),
});
export const CallResult = z.union([
  z.object({ ok: z.literal(true) }),
  z.object({ calls: z.array(Summary), next: z.string().nullable() }),
  z.object({
    call: Summary,
    turns: z.array(
      z.object({
        turnId: z.uuid(),
        agentId: z.uuid(),
        question: z.string(),
        answer: z.string().nullable(),
        status: z.enum(["pending", "answered", "interrupted"]),
        createdAt: z.iso.datetime(),
      }),
    ),
  }),
]);

async function access(db: Database, org: string, user: string, channel: string, speak: boolean) {
  const { membership, channel: current } = await requireChannelAccess(db, user, org, channel);
  if (current.deletedAt) throw new NotFoundError();
  // Administrator visibility is not membership in a conversation.
  const [member] = await db
    .select({ id: channelMembers.id })
    .from(channelMembers)
    .where(and(eq(channelMembers.orgId, org), eq(channelMembers.channelId, channel), eq(channelMembers.userId, user)));
  if (!member || (speak && !can(membership, "talk_to_agents"))) throw new ForbiddenError();
}

const owned = (org: string, user: string) => and(eq(calls.orgId, org), eq(calls.userId, user));
const expired = sql`${calls.lastActiveAt} <= now() - interval '2 minutes'`;
// Participants are a snapshot, including invited Orbis that never answered. A missing
// turn therefore cannot tell us whether the call still has all its participants.
const referencesActive = sql`exists (
  select 1 from ${schema.channels} c where c.org_id = ${calls}.org_id and c.id = ${calls}.channel_id
  and c.archived_at is null and c.deleted_at is null
) and jsonb_array_length(${calls}.participants) > 0 and not exists (
  select 1 from jsonb_array_elements(${calls}.participants) p
  where not exists (
    select 1 from ${schema.agents} a where a.org_id = ${calls}.org_id and a.id = (p->>'agentId')::uuid
    and a.archived_at is null and a.deleted_at is null
  )
)`;
/** Never take a channel or speaker identity from the audio request. */
export async function requireLiveCaller(db: Database, org: string, user: string, id: string) {
  const [call] = await db
    .select({ channelId: calls.channelId })
    .from(calls)
    .where(and(owned(org, user), eq(calls.id, id), isNull(calls.endedAt), sql`not (${expired})`, referencesActive));
  if (!call) throw new NotFoundError();
  await access(db, org, user, call.channelId, true);
}

const summaryFields = {
  id: calls.id,
  startedAt: calls.startedAt,
  endedAt: calls.endedAt,
  participants: calls.participants,
  turnCount: sql<number>`(select count(distinct t.turn_id)::int from ${turns} t where t.org_id = ${calls}.org_id and t.call_id = ${calls}.id)`,
};
function summary(
  row: Pick<typeof calls.$inferSelect, "id" | "startedAt" | "endedAt" | "participants"> & { turnCount: number },
) {
  if (!row.endedAt) throw new NotFoundError();
  return {
    id: row.id,
    participants: row.participants.map(({ agentId, name }) => ({ agentId, name })),
    startedAt: row.startedAt.toISOString(),
    endedAt: row.endedAt.toISOString(),
    turnCount: row.turnCount,
  };
}

export async function lensCalls(
  deps: AppDeps,
  orgId: string,
  userId: string,
  input: z.infer<typeof CallInput>,
): Promise<z.infer<typeof CallResult>> {
  const { db } = deps;
  const { channelId } = input;
  const scope = and(owned(orgId, userId), eq(calls.channelId, channelId));
  const filter = input.op === "list" ? scope : and(scope, eq(calls.id, input.id));
  // An archived conversation will fail access below. Discard only this caller's
  // invalid, still-open rows before that check. Completed history is immutable.
  if (input.op !== "start")
    await db.delete(calls).where(and(filter, isNull(calls.endedAt), sql`not (${referencesActive})`));
  await access(db, orgId, userId, channelId, input.op === "start" || input.op === "pulse");
  if (input.op === "start") {
    const { agents } = await lensOptions(
      db,
      userId,
      orgId,
      deps.config.ORBIT_MODEL_PROVIDERS,
      deps.extras?.sandbox?.machines?.hub,
    );
    const participants = input.targets.map((target) => {
      const agent = agents.find((a) => a.target === target);
      if (!agent) throw new ConflictError("Review the selected Orbis.", "lens.destination_changed");
      if (agent.billing === "api" && !input.allowApi)
        throw new ForbiddenError("Allow API billing or select a plan.", "lens.api_opt_in");
      return { agentId: agent.agentId, name: agent.name, target };
    });
    if (new Set(participants.map((a) => a.agentId)).size !== participants.length)
      throw new ValidationError("Choose each Orbi once.");
    const startedAt = new Date();
    const [added] = await db
      .insert(calls)
      .values({ id: input.id, orgId, userId, channelId, participants, startedAt, lastActiveAt: startedAt })
      .onConflictDoNothing()
      .returning({ id: calls.id });
    if (!added) throw new ConflictError("This call already exists.");
    return { ok: true };
  }
  // A missed disconnect is closed at the last heartbeat. Never revive it on a late pulse.
  if (input.op === "delete") {
    await db.delete(calls).where(filter);
    return { ok: true };
  }
  if (input.op === "pulse") {
    const [active] = await db
      .update(calls)
      .set({ lastActiveAt: sql`now()` })
      .where(and(filter, isNull(calls.endedAt), referencesActive, sql`not (${expired})`))
      .returning({ id: calls.id });
    if (!active) throw new NotFoundError();
    return { ok: true };
  }
  await db.transaction(async (tx) => {
    // A lost start response never connected. An explicit hangup still counts, even with no turns.
    if (input.op === "list" || input.op === "read")
      await tx
        .delete(calls)
        .where(and(filter, isNull(calls.endedAt), expired, eq(calls.startedAt, calls.lastActiveAt)));
    const ended = await tx
      .update(calls)
      .set({ endedAt: sql`case when ${expired} then ${calls.lastActiveAt} else now() end` })
      .where(and(filter, isNull(calls.endedAt), referencesActive, input.op === "end" ? undefined : expired))
      .returning({ id: calls.id });
    for (const row of ended)
      await tx
        .update(turns)
        .set({ status: "interrupted" })
        .where(and(eq(turns.orgId, orgId), eq(turns.callId, row.id), eq(turns.status, "pending")));
  });
  if (input.op === "end") return { ok: true };
  const completed = and(filter, isNotNull(calls.endedAt));
  if (input.op === "list") {
    let before: SQL | undefined;
    if (input.before !== undefined) {
      const parsed = cursor.safeParse(input.before.split("|"));
      if (!parsed.success) throw new ValidationError("Invalid call cursor.");
      const [timestamp, id] = parsed.data;
      const at = new Date(timestamp);
      before = or(lt(calls.startedAt, at), and(eq(calls.startedAt, at), lt(calls.id, id)));
    }
    const rows = await db
      .select(summaryFields)
      .from(calls)
      .where(and(completed, before))
      .orderBy(desc(calls.startedAt), desc(calls.id))
      .limit(21);
    const page = rows.slice(0, 20).map(summary);
    const last = page.at(-1);
    return { calls: page, next: rows.length > page.length && last ? last.startedAt + "|" + last.id : null };
  }
  const [row] = await db.select(summaryFields).from(calls).where(completed);
  if (!row) throw new NotFoundError();
  const records = await db
    .select({
      turnId: turns.turnId,
      agentId: turns.agentId,
      question: turns.question,
      answer: turns.answer,
      status: turns.status,
      createdAt: turns.createdAt,
    })
    .from(turns)
    .where(and(eq(turns.orgId, orgId), eq(turns.callId, row.id)))
    .orderBy(asc(turns.createdAt), asc(turns.id));
  return { call: summary(row), turns: records.map((t) => ({ ...t, createdAt: t.createdAt.toISOString() })) };
}

type Linked = { callId?: string; turnId?: string; target: string; question: string };
export async function recordLiveTurn<T extends { answer: string }>(
  db: Database,
  orgId: string,
  userId: string,
  input: Linked,
  run: (claim?: (agentId: string) => Promise<void>) => Promise<T>,
): Promise<T> {
  const { callId, turnId, target, question } = input;
  if (!callId || !turnId) return run();
  let claimed: string | undefined;
  const claim = async (agentId: string) => {
    claimed = await db.transaction(async (tx) => {
      const [call] = await tx
        .select()
        .from(calls)
        .where(
          and(
            owned(orgId, userId),
            eq(calls.id, callId),
            isNull(calls.endedAt),
            referencesActive,
            sql`not (${expired})`,
          ),
        )
        .for("update");
      if (!call || !call.participants.some((p) => p.agentId === agentId && p.target === target))
        throw new NotFoundError();
      await access(tx, orgId, userId, call.channelId, true);
      const [prior] = await tx
        .select({ question: turns.question })
        .from(turns)
        .where(and(eq(turns.orgId, orgId), eq(turns.callId, callId), eq(turns.turnId, turnId)))
        .limit(1);
      if (prior && prior.question !== question) throw new ConflictError("This utterance has changed.");
      const [pending] = await tx
        .insert(turns)
        .values({ orgId, callId, turnId, agentId, question })
        .onConflictDoNothing()
        .returning({ id: turns.id });
      if (!pending) throw new ConflictError("This Orbi already received the utterance.", "lens.duplicate_turn");
      await tx
        .update(calls)
        .set({ lastActiveAt: sql`now()` })
        .where(and(owned(orgId, userId), eq(calls.id, callId)));
      return pending.id;
    });
  };
  let result: T | undefined;
  try {
    result = await run(claim);
    return result;
  } finally {
    // The original row alone may settle after hangup. Deletion never recreates a record.
    if (claimed)
      await db
        .update(turns)
        .set(result ? { answer: result.answer, status: "answered" } : { status: "interrupted" })
        .where(and(eq(turns.orgId, orgId), eq(turns.callId, callId), eq(turns.id, claimed)));
  }
}
