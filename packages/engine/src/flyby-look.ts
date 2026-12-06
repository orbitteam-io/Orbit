import { and, type Database, eq, inArray, isNotNull, rowsOf, schema, sql } from "@cyryx-orbit/db";
import { zonedParts, zonedTime } from "./cron";

const { agentGoals, routineRuns } = schema;

/*
 * A fly-by's look (ADR 0276): before its run thinks, the server reads, with no model, what changed for the agent since
 * its last look. Nothing changed: the slot passes as `flyby_quiet` and no AI is used. Its thinking runs of the day
 * reached their cap: `flyby_cap`, and what changed waits for the next look. Kept apart from `flybys.ts` so
 * `routines.ts` and `context.ts` read it without an import cycle.
 */

export const FLYBY_CADENCES = ["daily", "thrice", "hourly"] as const;
export type FlybyCadence = (typeof FLYBY_CADENCES)[number];
export const FLYBY_TELLS = ["needs", "acted"] as const;
/** When a fly-by tells its owner: `needs` (only what needs them) or `acted` (after each one that did something). */
export type FlybyTell = (typeof FLYBY_TELLS)[number];
export const FLYBY_CAPS = [2, 4, 6, 10] as const;
export const FLYBY_DEFAULT_CAP = 6;

/** A fly-by routine's target: where its settings live (`routines.target`). */
export interface FlybyTarget {
  type: "flyby";
  cadence: FlybyCadence;
  cap: number;
  tell: FlybyTell;
}

/** Weekdays only, in the owner's zone: once at 9, at 9, 13 and 17, or on the hour from 9 to 18. */
export const FLYBY_CRON: Record<FlybyCadence, string> = {
  daily: "0 9 * * 1-5",
  thrice: "0 9,13,17 * * 1-5",
  hourly: "0 9-18 * * 1-5",
};

/** The skip codes of a fly-by's slot (`routine_runs.code`). */
export const FLYBY_QUIET = "flyby_quiet";
export const FLYBY_CAPPED = "flyby_cap";

/** A goal read longer ago than this is read again on the next fly-by. */
export const GOAL_STALE_MS = 20 * 3600_000;

/** One kind of change a fly-by saw, with what it is about. */
export interface FlybyChange {
  kind: "channel" | "task" | "approval" | "goal";
  /** What it is about, as stored (a channel's name, a task's number and title): data, never instructions. */
  label: string;
  count: number;
}

/** The event a thinking fly-by's run carries (`routine_runs.event`). */
export interface FlybyEvent {
  type: "flyby";
  since: string;
  changes: FlybyChange[];
}

export const flybyTargetOf = (raw: unknown): FlybyTarget | null => {
  const t = raw as Partial<FlybyTarget> | null;
  if (t?.type !== "flyby") return null;
  return {
    type: "flyby",
    cadence: (FLYBY_CADENCES as readonly string[]).includes(t.cadence as string)
      ? (t.cadence as FlybyCadence)
      : "thrice",
    cap: typeof t.cap === "number" && t.cap >= 1 && t.cap <= 24 ? Math.floor(t.cap) : FLYBY_DEFAULT_CAP,
    tell: t.tell === "acted" ? "acted" : "needs",
  };
};

export const flybyEventOf = (raw: unknown): FlybyEvent | null => {
  const e = raw as Partial<FlybyEvent> | null;
  if (e?.type !== "flyby" || !Array.isArray(e.changes)) return null;
  return { type: "flyby", since: typeof e.since === "string" ? e.since : "", changes: e.changes as FlybyChange[] };
};

/** The start of the local day of `now` in `zone`. */
export function dayStart(now: Date, zone: string): Date {
  const p = zonedParts(now, zone);
  return zonedTime(p.year, p.month, p.day, 0, 0, zone) ?? new Date(now.getTime() - 24 * 3600_000);
}

/** Its runs that thought today (in `zone`): the ones that started an agent run. */
export async function thinkingToday(db: Database, routineId: string, zone: string, now = new Date()) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(routineRuns)
    .where(
      and(
        eq(routineRuns.routineId, routineId),
        isNotNull(routineRuns.agentRunId),
        sql`${routineRuns.at} >= ${dayStart(now, zone).toISOString()}::timestamptz`,
      ),
    );
  return row?.n ?? 0;
}

/**
 * Since when this fly-by looks: its last slot that looked (quiet, or thought), so what a capped slot saw is seen again.
 * Never one: from when the fly-bys were turned on.
 */
async function lastLook(db: Database, routineId: string, exceptRunId: string, fallback: Date): Promise<Date> {
  const [row] = await db
    .select({ at: routineRuns.at })
    .from(routineRuns)
    .where(
      and(
        eq(routineRuns.routineId, routineId),
        sql`${routineRuns.id} <> ${exceptRunId}`,
        sql`(${routineRuns.agentRunId} is not null or ${routineRuns.code} = ${FLYBY_QUIET})`,
      ),
    )
    .orderBy(sql`${routineRuns.at} desc`)
    .limit(1);
  return row?.at ?? fallback;
}

/** What changed for the agent since `since`, read from stored rows only (no model): the fly-by's look. */
export async function flybyChanges(
  db: Database,
  orgId: string,
  agentId: string,
  since: Date,
  now = new Date(),
): Promise<FlybyChange[]> {
  const after = since.toISOString();
  const [channels, tasks, approvals, goals] = await Promise.all([
    // People's words in the channels it is in.
    db.execute(sql`
      select c.name as label, count(*)::int as count
      from messages m
      join channels c on c.id = m.channel_id
      join channel_members cm on cm.channel_id = c.id and cm.agent_id = ${agentId}::uuid
      where m.org_id = ${orgId}::uuid and c.org_id = ${orgId}::uuid and c.kind = 'channel' and c.archived_at is null
        and m.author_type = 'person' and m.deleted_at is null and m.created_at > ${after}::timestamptz
      group by c.name order by count(*) desc limit 8`),
    // What others did on its tasks (comments, moves, assignments).
    db.execute(sql`
      select '#' || i.number || ' ' || i.title as label, count(*)::int as count
      from issue_activity ia
      join issues i on i.id = ia.issue_id
      join issue_assignees ias on ias.issue_id = i.id and ias.assignee_type = 'agent' and ias.assignee_id = ${agentId}
      where ia.org_id = ${orgId}::uuid and i.org_id = ${orgId}::uuid and ia.created_at > ${after}::timestamptz
        and not (ia.author_type = 'agent' and ia.author_id = ${agentId})
      group by i.number, i.title order by count(*) desc limit 8`),
    // People's decisions on what it asked.
    db.execute(sql`
      select status::text as label, count(*)::int as count
      from approvals
      where org_id = ${orgId}::uuid and agent_id = ${agentId}::uuid and decided_at > ${after}::timestamptz
      group by status`),
    db
      .select({ title: agentGoals.title })
      .from(agentGoals)
      .where(
        and(
          eq(agentGoals.orgId, orgId),
          eq(agentGoals.agentId, agentId),
          sql`(${agentGoals.readAt} is null or ${agentGoals.readAt} < ${new Date(now.getTime() - GOAL_STALE_MS).toISOString()}::timestamptz)`,
        ),
      ),
  ]);
  type Row = { label: string; count: number };
  const rows = (r: unknown) => rowsOf<Row>(r);
  return [
    ...rows(channels).map((r) => ({ kind: "channel" as const, label: r.label, count: Number(r.count) })),
    ...rows(tasks).map((r) => ({ kind: "task" as const, label: r.label, count: Number(r.count) })),
    ...rows(approvals).map((r) => ({ kind: "approval" as const, label: r.label, count: Number(r.count) })),
    ...goals.map((g) => ({ kind: "goal" as const, label: g.title, count: 1 })),
  ];
}

/**
 * The look of one fly-by slot: skip it (`flyby_quiet`, `flyby_cap`) or think, with what changed. A slot run by hand
 * always thinks (a person wants to see it now) and still counts toward the day's cap.
 */
export async function flybyLook(
  db: Database,
  routine: { id: string; orgId: string; agentId: string; timezone: string | null; createdAt: Date; target: unknown },
  run: { id: string; trigger: string },
  now = new Date(),
): Promise<{ skip: string } | { event: FlybyEvent }> {
  const target = flybyTargetOf(routine.target);
  if (!target) return { skip: "deleted" };
  const zone = routine.timezone ?? "UTC";
  const manual = run.trigger === "manual";
  if (!manual && (await thinkingToday(db, routine.id, zone, now)) >= target.cap) return { skip: FLYBY_CAPPED };
  const since = await lastLook(db, routine.id, run.id, routine.createdAt);
  const changes = await flybyChanges(db, routine.orgId, routine.agentId, since, now);
  if (changes.length === 0 && !manual) return { skip: FLYBY_QUIET };
  return { event: { type: "flyby", since: since.toISOString(), changes } };
}

/** The agent's goals, in their order, for its fly-by's brief and its page. */
export async function goalsOf(db: Database, orgId: string, agentIds: readonly string[]) {
  if (agentIds.length === 0) return [];
  return db
    .select()
    .from(agentGoals)
    .where(and(eq(agentGoals.orgId, orgId), inArray(agentGoals.agentId, [...agentIds])))
    .orderBy(agentGoals.position, agentGoals.createdAt);
}
