import type { PubSub } from "@cyryx-orbit/adapters";
import { type Database, rowsOf, sql } from "@cyryx-orbit/db";
import { calendarRange } from "./calendar";
import { zonedParts } from "./cron";
import { getMembership } from "./organizations";
import { enqueueBatch } from "./outbox";
import { agendaHidden, agendaState, checkAgendaSources, localAgendaId } from "./right-hand-inbox";
import { keplerPrefsSql, readKeplerPrefs } from "./right-hand-prefs";
import { keplerFor, postFromKepler, saidOnce } from "./right-hand-proactive";
import type { SourceDeps } from "./right-hand-sources";
import { localDate } from "./rrule";

const MINUTE = 60_000;
const CHECK = "right_hand.agenda";
const lead = [0, 15, 30, 60];

// Use the existing ten-minute worker. Only queue members who opted in and have
// a potential event or deadline. Never copy a title or guest list into a job.
export async function enqueueAgenda(db: Database, now: Date) {
  const at = sql`${now.toISOString()}::timestamptz`;
  const candidates = rowsOf<{ org_id: string; user_id: string }>(
    await db.execute(sql`
    select m.org_id, m.user_id from organization_members m
    where coalesce(m.team_week->'agendaInbox'->>'paused','false') <> 'true' and (
      coalesce(m.team_week->'agendaInbox'->'selected','{}'::jsonb) <> '{}'::jsonb
      or ((${keplerPrefsSql.agendaLevel}) > 0 and (
      exists (select 1 from calendar_attendees a join calendar_events e on e.id = a.event_id
        where a.org_id = m.org_id and e.org_id = m.org_id and a.attendee_type = 'person'
          and a.attendee_id = m.user_id::text and a.status <> 'declined' and not e.all_day
          and e.start_at <= ${at} + interval '1 hour'
          and (e.start_at > ${at} or e.rule is not null or e.recurrence <> 'none'))
      or ((${keplerPrefsSql.agendaLevel}) >= 2 and exists (
        select 1 from issue_assignees a join issues i on i.id = a.issue_id
        where i.org_id = m.org_id and a.assignee_type = 'person' and a.assignee_id = m.user_id::text
          and i.status not in ('done','canceled')
          and i.due_date between (${at} at time zone 'UTC')::date - 1 and (${at} at time zone 'UTC')::date + 2
      )))))`),
  );
  return enqueueBatch(
    db,
    candidates.map(({ org_id: orgId, user_id: userId }) => ({
      orgId,
      kind: CHECK,
      payload: { userId },
      dedupeKey: [CHECK, orgId, userId, Math.floor(+now / (10 * MINUTE))].join(":"),
    })),
  );
}

export async function postAgenda(
  deps: SourceDeps & { pubsub?: PubSub },
  orgId: string,
  payload: Record<string, unknown>,
  now = new Date(),
) {
  const { db } = deps;
  const userId = payload.userId;
  if (typeof userId !== "string" || !(await getMembership(db, userId, orgId))) return;
  const { prefs, dayTimezone } = await readKeplerPrefs(db, orgId, userId);
  const level = prefs.agendaLevel;
  if (!(await keplerFor(db, orgId, userId))) return;
  const state = await agendaState(db, orgId, userId);
  if (state.paused) return;
  if (Object.keys(state.selected).length) await checkAgendaSources(deps, orgId, userId, now);
  if (!level) return;
  const inbox = await agendaState(db, orgId, userId);
  if (inbox.paused) return;
  let zone = dayTimezone;
  try {
    zonedParts(now, zone);
  } catch {
    zone = "UTC";
  }
  const today = localDate(now, zone);
  const next = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
  const deadlines = level >= 2 && zonedParts(now, zone).hour === prefs.dayHour;
  const until = +now + (lead[level] ?? 0) * MINUTE;
  const range = await calendarRange(
    { db },
    userId,
    orgId,
    deadlines ? new Date(+now - 86400000).toISOString() : now.toISOString(),
    deadlines ? new Date(+now + 2 * 86400000).toISOString() : new Date(until + 1).toISOString(),
  );
  const notify = async (key: string, bodyCode: string, bodyParams: Record<string, string>) => {
    await postFromKepler(deps, orgId, userId, {
      bodyCode,
      bodyParams,
      push: true,
      posted: async (tx) => {
        const current = await readKeplerPrefs(tx, orgId, userId, true);
        if (
          (await agendaState(tx, orgId, userId)).rev !== inbox.rev ||
          current.prefs.agendaLevel !== level ||
          current.dayTimezone !== dayTimezone ||
          current.prefs.dayHour !== prefs.dayHour
        )
          return true;
        return !(await saidOnce(tx, orgId, `agenda:${userId}:${key}`));
      },
    });
  };
  const times = new Set<string>();
  for (const event of range.events) {
    const start = Date.parse(event.start);
    if (
      event.allDay ||
      start <= +now ||
      start > until ||
      agendaHidden(inbox, localAgendaId("meeting", event.seriesId, event.occurrenceStart), now)
    )
      continue;
    const attending = event.participants.filter(
      (p) => !event.rsvp.some((r) => r.id === p.id && r.type === p.type && r.status === "declined"),
    );
    if (
      !attending.some((p) => p.type === "person" && p.id === userId) ||
      !attending.some((p) => p.type === "person" && p.id !== userId)
    )
      continue;
    times.add(event.start);
  }
  for (const time of times) {
    const { hour, minute } = zonedParts(new Date(time), zone);
    await notify("meeting:" + time, "agenda_meeting", {
      time: [hour, minute].map((n) => String(n).padStart(2, "0")).join(":"),
    });
  }
  if (!deadlines) return;
  for (const date of level === 3 ? [today, next] : [today]) {
    const tasks = range.deadlines.filter(
      (d) =>
        d.date === date &&
        !agendaHidden(inbox, localAgendaId("task", d.issueId), now) &&
        d.assignees.some((a) => a.type === "person" && a.id === userId),
    );
    if (!tasks.length) continue;
    const numbers = tasks
      .slice(0, 6)
      .map((d) => "#" + d.number)
      .join(", ");
    await notify("due:" + today + ":" + date, date === today ? "agenda_today" : "agenda_tomorrow", {
      tasks: numbers + (tasks.length > 6 ? " …" : ""),
    });
  }
}
