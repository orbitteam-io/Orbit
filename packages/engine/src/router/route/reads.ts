import {
  and,
  asc,
  type Database,
  desc,
  type Executor,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  ne,
  or,
  schema,
  sql,
} from "@cyryx-orbit/db";
import { audienceSql } from "../../audience";
import type { Message } from "../../messages";
import { agentOnlyNoticeSql } from "../../notices";
import { rightHandReaches } from "../../right-hand";
import { ACTIVE_RUN_STATUSES } from "../../run-inbox";
import { isPersonalWorkspace } from "../../workspace-mode";
import { socialReactionValues } from "../social";
import {
  ALONE_STRATEGY,
  DEFAULT_PICKS_PER_HOUR,
  DEFAULT_STRATEGY,
  ROUTER_SLICE,
  SOCIAL_REACTION_WINDOW_MS,
} from "./rules";

const t = schema;

/**
 * A message the router decides on by itself (`message.posted` in jobs.ts): no @agent (those runs start at once), no
 * answer to an agent's question, nothing handed to a run at work. Only such messages make a person's run of
 * messages: any other one ends it, before and after.
 */
const decidedHere = sql<boolean>`(cardinality(${t.messages.mentionedAgentIds}) = 0 and not (${t.messages.meta} ? 'answersQuestionId' or ${t.messages.meta} ? 'steeredRunIds'))`;

type Where = ReturnType<typeof and>;
type Routed = Pick<Message, "id" | "orgId" | "channelId" | "threadId" | "createdAt" | "authorUserId">;

/** The agents that may answer a message nobody mentioned anyone in, oldest first (the last tie-break). */
export function candidateRows(
  db: Database,
  message: Pick<Message, "orgId" | "channelId" | "authorAgentId">,
  byAgent: boolean,
  personId: string | null,
) {
  const channelId = sql`${message.channelId}::uuid`;
  const repliesByItself = eq(t.channelMembers.autoReply, true);
  return db
    .select({
      agentId: t.agents.id,
      handle: t.agents.handle,
      name: t.agents.name,
      role: t.agents.role,
      instructions: t.agents.instructions,
      builtin: t.agents.builtin,
    })
    .from(t.agents)
    .leftJoin(
      t.channelMembers,
      and(eq(t.channelMembers.agentId, t.agents.id), eq(t.channelMembers.channelId, message.channelId)),
    )
    .where(
      and(
        eq(t.agents.orgId, message.orgId),
        isNull(t.agents.archivedAt),
        // An agent on hold (`standing.ts`) leaves the message to the others.
        isNull(t.agents.operatorHoldAt),
        // The channel's agents that answer by themselves, and for a person's message the right hand too, which is in
        // no channel (ADR 0137, amendment of 2026-11-23).
        byAgent ? repliesByItself : or(repliesByItself, rightHandReaches(sql`${t.agents}`, channelId)),
        // Never the agent that wrote it.
        byAgent && message.authorAgentId ? ne(t.agents.id, message.authorAgentId) : undefined,
        // Never an agent this person may not talk to: not as a pick, and not as "the last agent" of a follow-up.
        audienceSql("agents", sql`${personId}::text`, { channelId }),
      ),
    )
    .orderBy(asc(t.agents.createdAt));
}

/**
 * What each candidate can reach, by connection label, and the workspace's shared connections. A person's own
 * connection is never named: the router's reason is read by the whole conversation.
 */
export async function grantsOf(db: Database, orgId: string, agentIds: string[]) {
  const shared = (joined: boolean) =>
    and(
      joined ? eq(t.connectorConnections.id, t.agentScopes.connectionId) : eq(t.connectorConnections.orgId, orgId),
      isNull(t.connectorConnections.revokedAt),
      isNull(t.connectorConnections.ownerUserId),
    );
  const [granted, connections] = await Promise.all([
    db
      .select({
        agentId: t.agentScopes.agentId,
        scope: t.agentScopes.scope,
        connectionLabel: t.connectorConnections.label,
      })
      .from(t.agentScopes)
      .leftJoin(t.connectorConnections, shared(true))
      .where(and(eq(t.agentScopes.orgId, orgId), inArray(t.agentScopes.agentId, agentIds))),
    db.select({ label: t.connectorConnections.label }).from(t.connectorConnections).where(shared(false)),
  ]);
  return { granted, apps: connections.map((c) => c.label) };
}

export async function channelOf(db: Database, message: Pick<Message, "orgId" | "channelId">) {
  const [row] = await db
    .select({
      id: t.channels.id,
      name: t.channels.name,
      topic: t.channels.topic,
      kind: t.channels.kind,
      leadAgentId: t.channels.leadAgentId,
    })
    .from(t.channels)
    .where(and(eq(t.channels.id, message.channelId), eq(t.channels.orgId, message.orgId)));
  return row;
}

/** The lines of the message's channel that `where` keeps, as the router reads them. */
function linesWhere(db: Database, message: Pick<Message, "orgId" | "channelId">, where: Where) {
  const m = t.messages;
  return db
    .select({
      id: m.id,
      body: m.body,
      userName: t.users.name,
      agentHandle: t.agents.handle,
      authorAgentId: m.authorAgentId,
      // An integration app speaks as `app:<id>`, the way the router names it everywhere.
      authorUserId: sql<string | null>`case when ${m.authorType} = 'app'
          then 'app:' || (${m.meta} -> 'app' ->> 'id') else ${m.authorUserId} end`,
      mentionedAgentIds: m.mentionedAgentIds,
      mentionedUserIds: m.mentionedUserIds,
      routable: decidedHere,
      // Whom the router gave it to (null: never decided) and whether a run it started is still at work.
      routedTo: t.routingDecisions.selectedAgentIds,
      routedBy: t.routingDecisions.strategy,
      working: sql<boolean>`exists (select 1 from ${t.agentRuns} r where r.org_id = ${m.orgId}
          and r.trigger_message_id = ${m.id} and ${inArray(sql`r.status`, [...ACTIVE_RUN_STATUSES])})`,
      threadId: m.threadId,
      // As text, read the same way by every driver. A quote copies the quoted words, so a message from a
      // confidential thread (ADR 0190) carries none.
      replyTo: sql<string | null>`case when coalesce(${m.meta}->>'confidential', '') = 'true' then null
          else (${m.meta}->'replyTo')::text end`,
      createdAt: m.createdAt,
    })
    .from(m)
    .leftJoin(t.users, eq(t.users.id, m.authorUserId))
    .leftJoin(t.agents, eq(t.agents.id, m.authorAgentId))
    .leftJoin(t.routingDecisions, and(eq(t.routingDecisions.orgId, m.orgId), eq(t.routingDecisions.messageId, m.id)))
    .where(and(eq(m.orgId, message.orgId), eq(m.channelId, message.channelId), where));
}

export type HistoryLine = Awaited<ReturnType<typeof linesWhere>>[number];

/**
 * What came before the message, newest first: its thread, or for a top-level message the channel as people see it
 * (replies included). A notice only its agent reads (ADR 0095) was said by nobody, so it never counts. Then the
 * message a reply sits under (what the thread is about, however old), the workspace's people, and whether the
 * workspace is a personal one (ADR 0159).
 */
export function conversationOf(
  db: Database,
  message: Pick<Message, "id" | "orgId" | "channelId" | "threadId" | "createdAt">,
) {
  const m = t.messages;
  return Promise.all([
    linesWhere(
      db,
      message,
      and(
        isNull(m.deletedAt),
        sql`not ${agentOnlyNoticeSql(sql`${m.meta}`)}`,
        message.threadId ? eq(m.threadId, message.threadId) : undefined,
        ne(m.id, message.id),
        lte(m.createdAt, message.createdAt),
      ),
    )
      .orderBy(desc(m.createdAt))
      .limit(ROUTER_SLICE.messages),
    message.threadId
      ? linesWhere(db, message, and(eq(m.id, message.threadId), isNull(m.deletedAt)))
      : Promise.resolve([] as HistoryLine[]),
    db
      .select({ id: t.users.id, name: t.users.name, handle: t.organizationMembers.handle })
      .from(t.organizationMembers)
      .innerJoin(t.users, eq(t.users.id, t.organizationMembers.userId))
      .where(eq(t.organizationMembers.orgId, message.orgId)),
    isPersonalWorkspace(db, message.orgId),
  ]);
}

/** The author's name as the router's question gives it: a person's name, or an agent's `@handle`. */
export async function authorNameOf(db: Database, message: Pick<Message, "authorUserId" | "authorAgentId">) {
  if (message.authorUserId) {
    return db.select({ name: t.users.name }).from(t.users).where(eq(t.users.id, message.authorUserId));
  }
  if (message.authorAgentId) {
    return db
      .select({ name: sql<string>`'@' || ${t.agents.handle}` })
      .from(t.agents)
      .where(eq(t.agents.id, message.authorAgentId));
  }
  return [];
}

/** No other person in the channel: R2 gives a message there to its one agent. */
export async function aloneInChannel(
  db: Executor,
  message: { orgId: string; channelId: string; authorUserId: string | null },
) {
  if (!message.authorUserId) return false;
  const cm = t.channelMembers;
  const [someone] = await db
    .select({ id: cm.id })
    .from(cm)
    .where(
      and(
        eq(cm.orgId, message.orgId),
        eq(cm.channelId, message.channelId),
        sql`${cm.userId} is not null`,
        ne(cm.userId, message.authorUserId),
      ),
    )
    .limit(1);
  return someone === undefined;
}

/**
 * The same person's next message here, within `quietMs` and before anyone else's, is one the router decides on by
 * itself: that one decides for this one too.
 */
export async function continuedSoon(db: Executor, message: Routed, quietMs: number) {
  const m = t.messages;
  const [next] = await db
    .select({ authorUserId: m.authorUserId, routable: decidedHere })
    .from(m)
    .where(
      and(
        eq(m.orgId, message.orgId),
        eq(m.channelId, message.channelId),
        message.threadId ? eq(m.threadId, message.threadId) : isNull(m.threadId),
        isNull(m.deletedAt),
        // Postgres keeps microseconds while `createdAt` holds milliseconds: the message itself reads as "after" it.
        ne(m.id, message.id),
        gt(m.createdAt, message.createdAt),
        lte(m.createdAt, new Date(message.createdAt.getTime() + quietMs)),
      ),
    )
    .orderBy(asc(m.createdAt))
    .limit(1);
  return next !== undefined && next.authorUserId === message.authorUserId && next.routable;
}

/**
 * The channel's responsible agent has a run at work in this channel (not a routine's): a room message given to it
 * would wait for that turn to end, so the room keeps its own pick meanwhile. One still queued reads it when it starts.
 */
export async function leadAtWork(db: Database, message: Pick<Message, "orgId" | "channelId">, leadId: string) {
  const r = t.agentRuns;
  const [busy] = await db
    .select({ id: r.id })
    .from(r)
    .where(
      and(
        eq(r.orgId, message.orgId),
        eq(r.agentId, leadId),
        eq(r.channelId, message.channelId),
        eq(r.status, "running"),
        eq(r.background, false),
      ),
    )
    .limit(1);
  return busy !== undefined;
}

/** The channel made `DEFAULT_PICKS_PER_HOUR` default picks within the last hour already. */
export async function defaultCapReached(db: Database, message: Pick<Message, "orgId" | "channelId">) {
  const d = t.routingDecisions;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(d)
    .where(
      and(
        eq(d.orgId, message.orgId),
        eq(d.channelId, message.channelId),
        gt(d.createdAt, new Date(Date.now() - 60 * 60_000)),
        // A coordinator's default (ADR 0093, before ADR 0137) within the hour counts too.
        sql`(${inArray(d.strategy, [DEFAULT_STRATEGY, ALONE_STRATEGY])} or ${d.reason} like 'coordinator; default%')`,
      ),
    );
  return (row?.n ?? 0) >= DEFAULT_PICKS_PER_HOUR;
}

/** An agent reacted socially to this person's messages here lately: one is warm, one on every message is noise. */
export async function reactedLately(db: Database, message: Pick<Message, "orgId" | "channelId" | "authorUserId">) {
  const since = new Date(Date.now() - SOCIAL_REACTION_WINDOW_MS);
  const r = t.messageReactions;
  const m = t.messages;
  const [row] = await db
    .select({ one: sql<number>`1` })
    .from(r)
    .innerJoin(m, and(eq(m.orgId, r.orgId), eq(m.id, r.messageId)))
    .where(
      and(
        eq(r.orgId, message.orgId),
        sql`${r.agentId} is not null`,
        gt(r.createdAt, since),
        inArray(r.reaction, socialReactionValues()),
        eq(m.channelId, message.channelId),
        eq(m.authorUserId, message.authorUserId ?? ""),
        gt(m.createdAt, since),
      ),
    )
    .limit(1);
  return row !== undefined;
}
