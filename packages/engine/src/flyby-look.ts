import { and, type Database, eq, inArray, isNotNull, isNull, rowsOf, schema, sql } from "@cyryx-orbit/db";
import { occurrences } from "./calendar";
import { zonedParts, zonedTime } from "./cron";

const { agentGoals, calendarAttendees, calendarEvents, routineRuns, routines } = schema;

/*
 * A fly-by's look (ADR 0276): before its run thinks, the server reads, with no model, what changed for the agent since
 * its last look. Nothing changed: the slot passes as `flyby_quiet` and no AI is used. Its thinking runs of the day
 * reached their cap: `flyby_cap`, and what changed waits for the next look. Kept apart from `flybys.ts` so
 * `routines.ts` and `context.ts` read it without an import cycle.
 */

export const FLYBY_CADENCES = ["daily", "thrice", "hourly"] as const;
export type FlybyCadence = (typeof FLYBY_CADENCES)[number];
export const FLYBY_TELLS = ["needs", "acted"] as const;
export type FlybyTell = (typeof FLYBY_TELLS)[number];
export const FLYBY_MODES = ["goals", "check_in"] as const;
export type FlybyMode = (typeof FLYBY_MODES)[number];
export const FLYBY_CAPS = [2, 4, 6, 10] as const;
/** Two a day unless its owner picks more: each Fly-by that acts spends the plan people's replies need (2026-12-09). */
export const FLYBY_DEFAULT_CAP = 2;

/** A fly-by routine's target: where its settings live (`routines.target`). */
export interface FlybyTarget {
  type: "flyby";
  /** Absent on legacy rows: goal-working fly-by. */
  mode: FlybyMode;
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

/**
 * How far ahead a fly-by sees meetings, by cadence: past its next slot, so a meeting is prepared at the slot before
 * it, never during it.
 */
export const FLYBY_MEETING_AHEAD_MS: Record<FlybyCadence, number> = {
  daily: 26 * 3600_000,
  thrice: 6 * 3600_000,
  hourly: 2 * 3600_000,
};

/** An open task of the agent's with no move for this long has gone quiet; a fly-by sees it once, as it crosses. */
export const FLYBY_QUIET_AFTER_MS = 3 * 24 * 3600_000;

/**
 * One kind of change a fly-by saw, with what it is about. Besides what moved (`channel`, `task`, `approval`, `goal`),
 * what is coming and what stopped (ADR 0276, addendum of 2026-12-07): `meeting`, one on the calendar it is part of
 * that came into view, with its start in `at`; `quiet`, an open task of its own that nobody moved for three days,
 * with its last move in `at`.
 */
export interface FlybyChange {
  kind: "channel" | "task" | "approval" | "goal" | "meeting" | "quiet" | "routine";
  /** What it is about, as stored (a channel's name, a task's number and title): data, never instructions. */
  label: string;
  count: number;
  /** ISO time: a meeting's start, a quiet task's last move. */
  at?: string;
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
    mode: t.mode === "check_in" ? "check_in" : "goals",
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
async function lastLook(db: Database, routineId: string, exceptRunId: string): Promise<Date | null> {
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
  return row?.at ?? null;
}

/** What changed for the agent since `since`, read from stored rows only (no model): the fly-by's look. */
export async function flybyChanges(
  db: Database,
  orgId: string,
  agentId: string,
  since: Date,
  now = new Date(),
  opts: { meetingAheadMs?: number; firstLook?: boolean } = {},
): Promise<FlybyChange[]> {
  const meetingAheadMs = opts.meetingAheadMs ?? FLYBY_MEETING_AHEAD_MS.thrice;
  const after = since.toISOString();
  // A first look sees every task already quiet; later ones only those that went quiet since.
  const quietFrom = new Date(opts.firstLook ? 0 : since.getTime() - FLYBY_QUIET_AFTER_MS).toISOString();
  const quietTo = new Date(now.getTime() - FLYBY_QUIET_AFTER_MS).toISOString();
  const [channels, tasks, approvals, goals, meetings, quiet, routineProblems] = await Promise.all([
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
    // A first look sees every meeting in its window; later ones only what came into view since.
    meetingsInView(
      db,
      orgId,
      agentId,
      opts.firstLook ? new Date(now.getTime() - meetingAheadMs) : since,
      now,
      meetingAheadMs,
    ),
    // Its open tasks whose last move (theirs or anyone's) crossed three days ago since the last look.
    db.execute(sql`
      select '#' || i.number || ' ' || i.title as label, q.moved as at
      from issues i
      join issue_assignees ias on ias.issue_id = i.id and ias.assignee_type = 'agent' and ias.assignee_id = ${agentId}
      cross join lateral (
        select greatest(i.updated_at, coalesce(
          (select max(ia.created_at) from issue_activity ia where ia.issue_id = i.id), i.updated_at)) as moved
      ) q
      where i.org_id = ${orgId}::uuid and i.status in ('todo', 'in_progress', 'in_review')
        and q.moved > ${quietFrom}::timestamptz and q.moved <= ${quietTo}::timestamptz
      order by q.moved limit 8`),
    // Its routines that began failing or paused since the last look. Their prompts are never put in the event.
    db
      .select({ label: routines.name })
      .from(routines)
      .where(
        and(
          eq(routines.orgId, orgId),
          eq(routines.agentId, agentId),
          isNull(routines.deletedAt),
          sql`${routines.target}->>'type' <> 'flyby'`,
          sql`${routines.updatedAt} > ${after}::timestamptz`,
          sql`(${routines.failuresInRow} > 0 or ${routines.pausedReason} is not null)`,
        ),
      )
      .limit(8),
  ]);
  type Row = { label: string; count: number };
  const rows = (r: unknown) => rowsOf<Row>(r);
  return [
    ...rows(channels).map((r) => ({ kind: "channel" as const, label: r.label, count: Number(r.count) })),
    ...rows(tasks).map((r) => ({ kind: "task" as const, label: r.label, count: Number(r.count) })),
    ...rows(approvals).map((r) => ({ kind: "approval" as const, label: r.label, count: Number(r.count) })),
    ...goals.map((g) => ({ kind: "goal" as const, label: g.title, count: 1 })),
    ...meetings,
    ...rowsOf<{ label: string; at: Date | string }>(quiet).map((r) => ({
      kind: "quiet" as const,
      label: r.label,
      count: 1,
      at: new Date(r.at).toISOString(),
    })),
    ...routineProblems.map((r) => ({ kind: "routine" as const, label: r.label, count: 1 })),
  ];
}

/**
 * The meetings the agent is part of (an attendee that didn't decline, or one of the members of its channel) whose
 * start came into view since the last look: after `since` plus the window and up to `now` plus it, and still ahead.
 * Each occurrence of a series counts on its own; an edited one stands for the one it replaced.
 */
async function meetingsInView(
  db: Database,
  orgId: string,
  agentId: string,
  since: Date,
  now: Date,
  aheadMs: number,
): Promise<FlybyChange[]> {
  const from = new Date(Math.max(since.getTime() + aheadMs, now.getTime()));
  const to = new Date(now.getTime() + aheadMs);
  if (from >= to) return [];
  const rows = await db
    .select()
    .from(calendarEvents)
    .where(
      and(
        eq(calendarEvents.orgId, orgId),
        isNull(calendarEvents.deletedAt),
        sql`${calendarEvents.startAt} < ${to.toISOString()}::timestamptz`,
        sql`(${calendarEvents.recurrence} <> 'none' or ${calendarEvents.rule} is not null or ${calendarEvents.startAt} >= ${from.toISOString()}::timestamptz)`,
        sql`(exists (select 1 from ${calendarAttendees} a where a.event_id = coalesce(${calendarEvents.overrideOf}, ${calendarEvents.id})
              and a.attendee_type = 'agent' and a.attendee_id = ${agentId} and a.status <> 'declined')
          or exists (select 1 from channel_members cm where cm.channel_id = ${calendarEvents.channelId}
              and cm.agent_id = ${agentId}::uuid))`,
      ),
    );
  const edited = new Set(
    rows.filter((r) => r.overrideOf && r.originalStart).map((r) => `${r.overrideOf}|${r.originalStart?.toISOString()}`),
  );
  const starts = rows.flatMap((r) => {
    if (r.overrideOf) return [{ title: r.title, start: r.startAt }];
    return occurrences(r, from, to)
      .filter((o) => !o.occurrenceStart || !edited.has(`${r.id}|${o.occurrenceStart}`))
      .map((o) => ({ title: r.title, start: o.start }));
  });
  return starts
    .filter((m) => m.start >= from && m.start < to)
    .sort((a, b) => a.start.getTime() - b.start.getTime())
    .slice(0, 8)
    .map((m) => ({ kind: "meeting" as const, label: m.title, count: 1, at: m.start.toISOString() }));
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
  const last = await lastLook(db, routine.id, run.id);
  const since = last ?? routine.createdAt;
  const changes = await flybyChanges(db, routine.orgId, routine.agentId, since, now, {
    meetingAheadMs: FLYBY_MEETING_AHEAD_MS[target.cadence],
    firstLook: !last,
  });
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
