import type { PubSub } from "@cyryx-orbit/adapters";
import { and, type Executor, eq, inArray, schema, sql } from "@cyryx-orbit/db";
import { calendarRange } from "./calendar";
import { openSecret, type SealedSecret, sealSecret, sha256 } from "./crypto";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { requirePermission } from "./organizations";
import { readKeplerPrefs } from "./right-hand-prefs";
import { keplerFor, postFromKepler, saidKey, saidOnce } from "./right-hand-proactive";
import { type AgendaEntry, agendaReaders, type Reader, type SourceDeps } from "./right-hand-sources";
import { localDate } from "./rrule";

const HOUR = 3600000,
  DAY = 24 * HOUR;
const { organizationMembers: members } = schema;
type Deps = SourceDeps & { pubsub?: PubSub };
type Selection = {
  kind: Reader["kind"];
  agentId: string;
  binding: string;
  checked?: number;
  failed?: boolean;
  snapshot?: SealedSecret;
};
type Mark = { until: number; action: "done" | "dismiss" | "snooze"; batch: number; previous?: number };
type State = {
  rev: number;
  selected: Record<string, Selection>;
  marks: Record<string, Mark>;
  paused?: boolean;
  lastCheck?: number;
  lastAlert?: number;
};
export type AgendaChange = {
  rev: number;
  op: "select" | "remove" | "check" | "pause" | "resume" | "done" | "dismiss" | "snooze" | "restore" | "clear" | "undo";
  id?: string;
  agentId?: string;
  hours?: number;
  olderOnly?: boolean;
};
const member = (orgId: string, userId: string) => and(eq(members.orgId, orgId), eq(members.userId, userId));
const aad = (org: string, user: string, source: string, selection: Selection) =>
  ["agenda", org, user, source, selection.agentId, selection.binding].join(":");

export async function agendaState(db: Executor, orgId: string, userId: string, lock = false): Promise<State> {
  const query = db
    .select({ state: sql<State | null>`${members.teamWeek}->'agendaInbox'` })
    .from(members)
    .where(member(orgId, userId));
  const [row] = await (lock ? query.for("update") : query);
  if (!row) throw new NotFoundError("Not a member");
  return row.state ?? { rev: 0, selected: {}, marks: {} };
}

async function change(
  deps: SourceDeps,
  org: string,
  user: string,
  rev: number,
  now: number,
  update: (s: State) => void,
) {
  return deps.db.transaction(async (tx) => {
    const s = await agendaState(tx, org, user, true);
    if (s.rev !== rev) throw new ConflictError("Reload your pending items before changing them.");
    for (const [key, mark] of Object.entries(s.marks)) {
      // Keep the wake-up key through refreshes until the provider's seven-day window closes.
      if (mark.until + (mark.action === "snooze" ? 7 * DAY : 0) <= now) delete s.marks[key];
    }
    update(s);
    s.rev++;
    await tx
      .update(members)
      .set({
        teamWeek: sql`${members.teamWeek} || ${JSON.stringify({ agendaInbox: s })}::jsonb`,
      })
      .where(member(org, user));
    return s;
  });
}

export function localAgendaId(kind: "task" | "meeting", id: string, occurrence?: string | null) {
  return sha256([kind, id, occurrence ?? ""].join(":"));
}
export const agendaHidden = (s: State, id: string, now: Date) => (s.marks[id]?.until ?? 0) > +now;
const match = (readers: Reader[], id: string, sel: Selection) =>
  readers.find((r) => r.id === id && r.agentId === sel.agentId && r.binding === sel.binding);

async function externalItems(deps: SourceDeps, org: string, user: string, s: State, readers: Reader[]) {
  const items: AgendaEntry[] = [];
  for (const [id, sel] of Object.entries(s.selected)) {
    if (!sel.snapshot || sel.failed || !match(readers, id, sel) || !deps.connectors) continue;
    try {
      const json = await openSecret(deps.connectors.keyWrappers, sel.snapshot, aad(org, user, id, sel));
      items.push(...(JSON.parse(json) as AgendaEntry[]));
    } catch {
      sel.failed = true;
    }
  }
  return items;
}

async function localItems(deps: SourceDeps, org: string, user: string, agentId: string, now: Date) {
  const range = await calendarRange(
    deps,
    user,
    org,
    new Date(+now - 7 * DAY).toISOString(),
    new Date(+now + 2 * DAY).toISOString(),
  );
  const items: AgendaEntry[] = [];
  for (const t of range.deadlines) {
    if (!t.assignees.some((p) => p.type === "person" && p.id === user)) continue;
    items.push({
      id: localAgendaId("task", t.issueId),
      kind: "task",
      title: "#" + t.number + " " + t.title.slice(0, 120),
      source: "orbit",
      agentId,
      at: t.date,
    });
  }
  for (const e of range.events) {
    if (e.allDay || Date.parse(e.start) <= +now) continue;
    const attending = e.participants.filter(
      (p) =>
        p.type === "person" && !e.rsvp.some((r) => r.type === "person" && r.id === p.id && r.status === "declined"),
    );
    if (attending.length < 2 || !attending.some((p) => p.id === user)) continue;
    items.push({
      id: localAgendaId("meeting", e.seriesId, e.occurrenceStart),
      kind: "meeting",
      title: e.title.slice(0, 120),
      source: "orbit",
      agentId,
      at: e.start,
    });
  }
  return items;
}

export async function agendaView(deps: SourceDeps, org: string, user: string, now = new Date()) {
  await requirePermission(deps.db, user, org, "read");
  const kepler = await keplerFor(deps.db, org, user);
  if (!kepler) return undefined;
  const state = await agendaState(deps.db, org, user);
  const readers = await agendaReaders(deps.db, org, user);
  const external = await externalItems(deps, org, user, state, readers);
  const sources = readers.map((r) => {
    const sel = state.selected[r.id];
    const selected = sel?.agentId === r.agentId;
    return {
      id: r.id,
      kind: r.kind,
      agent: r.agent,
      agentId: r.agentId,
      label: r.label,
      selected,
      unavailable: selected && (sel?.binding !== r.binding || !!sel?.failed),
      checked: selected ? (sel?.checked ?? null) : null,
    };
  });
  for (const [id, sel] of Object.entries(state.selected)) {
    if (!sources.some((r) => r.id === id && r.selected))
      sources.push({
        id,
        kind: sel.kind,
        agent: "",
        agentId: sel.agentId,
        label: "",
        selected: true,
        unavailable: true,
        checked: sel.checked ?? null,
      });
  }
  const local = await localItems(deps, org, user, kepler.id, now);
  const items = [...external, ...local]
    .filter((i) => i.kind !== "meeting" || Date.parse(i.at) > +now)
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((item) => {
      const mark = state.marks[item.id];
      const active = mark && mark.until > +now;
      return { ...item, status: active ? mark.action : "open", until: active ? mark.until : null };
    });
  return {
    rev: state.rev,
    paused: !!state.paused,
    sources,
    items,
    agentId: kepler.id,
    agent: kepler.name,
    canUndo: Object.values(state.marks).some((m) => m.action !== "snooze" && m.until > +now + DAY - HOUR),
  };
}

// No provider I/O under a database lock. A late read can neither revive a removed
// selection nor overwrite a newer dismissal, snooze or pause.
async function refresh(deps: SourceDeps, org: string, user: string, s: State, now: Date, manual: boolean) {
  const wrapper = deps.connectors?.keyWrappers[0];
  if (s.paused || !Object.keys(s.selected).length) return s;
  if (manual && s.lastCheck && +now - s.lastCheck < 30000) return s;
  const results: Record<string, Selection> = {};
  for (const [id, sel] of Object.entries(s.selected)) {
    const reader = match(await agendaReaders(deps.db, org, user), id, sel);
    if (!manual && sel.checked && +now - sel.checked < (reader?.kind === "mail" ? HOUR / 2 : 2 * HOUR)) continue;
    const current = await agendaState(deps.db, org, user);
    if (current.rev !== s.rev || current.paused || !(await keplerFor(deps.db, org, user))) return current;
    const next: Selection = { kind: sel.kind, agentId: sel.agentId, binding: sel.binding, checked: +now, failed: true };
    results[id] = next;
    if (!reader || !wrapper) continue;
    try {
      const items = await reader.read(deps, now);
      if (!match(await agendaReaders(deps.db, org, user), id, sel)) continue;
      next.snapshot = await sealSecret(wrapper, JSON.stringify(items), aad(org, user, id, sel));
      next.failed = false;
    } catch {
      /* One unavailable account does not stop the remaining sources. */
    }
  }
  if (!Object.keys(results).length) return s;
  return change(deps, org, user, s.rev, +now, (current) => {
    Object.assign(current.selected, results);
    current.lastCheck = +now;
  });
}

export async function changeAgenda(deps: SourceDeps, org: string, user: string, input: AgendaChange, now = new Date()) {
  const view = await agendaView(deps, org, user, now);
  if (!view) throw new NotFoundError("No private agenda");
  if (view.rev !== input.rev) throw new ConflictError("This agenda has changed.");
  if (input.op === "check") {
    const current = await agendaState(deps.db, org, user);
    if (current.rev !== input.rev) throw new ConflictError("This agenda has changed.");
    await refresh(deps, org, user, current, now, true);
    return;
  }
  const id = input.id ?? "";
  const reader =
    input.op === "select"
      ? (await agendaReaders(deps.db, org, user)).find((r) => r.id === id && r.agentId === input.agentId)
      : undefined;
  await change(deps, org, user, input.rev, +now, (s) => {
    if (input.op === "pause" || input.op === "resume") {
      s.paused = input.op === "pause";
      return;
    }
    if (input.op === "select") {
      if (!reader) throw new NotFoundError("Source not available");
      if (!s.selected[id] && Object.keys(s.selected).length >= 12) throw new ValidationError("At most 12 sources");
      s.selected[id] = { kind: reader.kind, agentId: reader.agentId, binding: reader.binding };
      return;
    }
    if (input.op === "remove") {
      if (!Object.hasOwn(s.selected, id)) throw new NotFoundError("Source not available");
      delete s.selected[id];
      return;
    }
    if (input.op === "undo") {
      const recent = Object.values(s.marks).filter((m) => m.action !== "snooze" && m.until > +now + DAY - HOUR);
      const batch = Math.max(...recent.map((m) => m.batch));
      for (const [key, m] of Object.entries(s.marks)) {
        if (m.batch !== batch) continue;
        if (m.previous && m.previous > +now) s.marks[key] = { action: "snooze", until: m.previous, batch: 0 };
        else delete s.marks[key];
      }
      return;
    }
    const targets =
      input.op === "clear"
        ? view.items.filter(
            (i) =>
              (i.status === "open" || i.status === "snooze") &&
              (!input.agentId || i.agentId === input.agentId) &&
              (!input.olderOnly || Date.parse(i.at) < +now - DAY),
          )
        : view.items.filter((i) => i.id === id);
    if (!targets.length && input.op !== "clear") throw new NotFoundError("Item not available");
    for (const item of targets) {
      if (input.op === "restore") delete s.marks[item.id];
      else if (input.op === "snooze") {
        const hours = input.hours ?? 1;
        if (!Number.isInteger(hours) || hours < 1 || hours > 168) throw new ValidationError("Invalid snooze");
        s.marks[item.id] = { action: "snooze", until: +now + hours * HOUR, batch: s.rev + 1 };
      } else if (["clear", "done", "dismiss"].includes(input.op)) {
        s.marks[item.id] = {
          action: input.op === "done" ? "done" : "dismiss",
          until: +now + DAY,
          batch: s.rev + 1,
          previous: item.status === "snooze" ? (item.until ?? undefined) : undefined,
        };
      } else throw new ValidationError("Invalid agenda change");
    }
  });
}

// Alert only in the member's private DM. No subject, sender, meeting title or
// message body goes into a push, model prompt, log or queued job.
export async function checkAgendaSources(deps: Deps, org: string, user: string, now: Date) {
  const s = await agendaState(deps.db, org, user);
  if (s.paused || !Object.keys(s.selected).length) return;
  const state = await refresh(deps, org, user, s, now, false);
  const { prefs, dayTimezone } = await readKeplerPrefs(deps.db, org, user);
  const level = prefs.agendaLevel;
  if (!level || state.paused) return;
  const readers = await agendaReaders(deps.db, org, user);
  const items = await externalItems(deps, org, user, state, readers);
  let zone = dayTimezone;
  try {
    localDate(now, zone);
  } catch {
    zone = "UTC";
  }
  const localHour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: zone }).format(now),
  );
  const due = items.filter(
    (i) =>
      !agendaHidden(state, i.id, now) &&
      (i.kind === "mail"
        ? i.urgent || level > 1 || localHour === prefs.dayHour
        : Date.parse(i.at) > +now && Date.parse(i.at) <= +now + ([0, 15, 30, 60][level] ?? 0) * 60000),
  );
  if (!due.length) return;
  const max = level === 1 ? 6 : 3;
  const ordered = due.sort(
    (a, b) =>
      Number(b.kind === "meeting") - Number(a.kind === "meeting") ||
      Number(b.urgent) - Number(a.urgent) ||
      a.at.localeCompare(b.at),
  );
  const candidates = ordered.map((i) => ({
    item: i,
    key: "inbox:" + user + ":" + i.id + ":" + (state.marks[i.id]?.until ?? 0),
  }));
  const { outbox } = schema;
  const prior = await deps.db
    .select({ key: outbox.dedupeKey })
    .from(outbox)
    .where(
      inArray(
        outbox.dedupeKey,
        candidates.map((c) => saidKey(org, c.key)),
      ),
    );
  const sent = new Set(prior.map((p) => p.key));
  const fresh = candidates.filter((c) => !sent.has(saidKey(org, c.key))).slice(0, max);
  if (!fresh.length) return;
  const meetings = fresh.filter((c) => c.item.kind === "meeting").length;
  await postFromKepler(deps, org, user, {
    bodyCode: "agenda_external",
    bodyParams: { mail: String(fresh.length - meetings), meetings: String(meetings) },
    push: true,
    posted: async (tx) => {
      const current = await agendaState(tx, org, user, true);
      if (
        current.rev !== state.rev ||
        current.paused ||
        (await readKeplerPrefs(tx, org, user)).prefs.agendaLevel !== level
      )
        return true;
      const gap = (level === 3 ? 5 : 15) * 60000;
      if (current.lastAlert && +now - current.lastAlert < gap) return true;
      if (
        level === 1 &&
        fresh.every((c) => c.item.kind === "mail" && !c.item.urgent) &&
        !(await saidOnce(tx, org, "low:" + user + ":" + localDate(now, zone)))
      )
        return true;
      for (const candidate of fresh) {
        await saidOnce(tx, org, candidate.key);
        if (state.marks[candidate.item.id]?.action === "snooze")
          await saidOnce(tx, org, "inbox:" + user + ":" + candidate.item.id + ":0");
      }
      await tx
        .update(members)
        .set({
          teamWeek: sql`jsonb_set(${members.teamWeek}, '{agendaInbox,lastAlert}', to_jsonb(${+now}::bigint))`,
        })
        .where(member(org, user));
      return false;
    },
  });
}
