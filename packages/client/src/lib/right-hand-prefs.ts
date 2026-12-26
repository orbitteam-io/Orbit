import type { TFunction } from "i18next";
import { hourText } from "./team-week";

/**
 * What a person lets the right hand do for them by itself: its daily card ("Resumo do dia"), its weekly card
 * ("Semana da equipe", an administrator's), the summary of approvals waiting and reminders of what they agreed on.
 * Mirrors packages/engine/src/right-hand-prefs.ts.
 */

/** The right hand's other switches, shown only where the server lists them (`KeplerPrefs.switches`). */
export type KeplerSwitch = "digest" | "reminders" | "teamWatch" | "welcomePeople";

export interface AgendaInbox {
  rev: number;
  paused: boolean;
  canUndo: boolean;
  agent: string;
  agentId: string;
  sources: {
    id: string;
    kind: "mail" | "meeting";
    label: string;
    agent: string;
    agentId: string;
    checked: number | null;
    selected: boolean;
    unavailable: boolean;
  }[];
  items: {
    id: string;
    kind: "mail" | "meeting" | "task";
    title: string;
    at: string;
    source: string;
    agentId: string;
    urgent?: boolean;
    status: string;
    until: number | null;
  }[];
}
export interface AgendaInput {
  rev: number;
  op: "select" | "remove" | "check" | "pause" | "resume" | "done" | "dismiss" | "snooze" | "restore" | "clear" | "undo";
  id?: string;
  agentId?: string;
  hours?: number;
  olderOnly?: boolean;
}

export function agendaPanel(
  t: TFunction,
  locale: string,
  inbox: AgendaInbox | undefined,
  filter: string,
  history: boolean,
  save: (patch: KeplerPrefsPatch) => void,
  setFilter: (value: string) => void,
  setHistory: (value: boolean) => void,
) {
  type Action = { key?: string; label: string; run: () => void };
  const rows: { id: string; label: string; actions: Action[] }[] = [];
  if (!inbox) return rows;
  const { rev, sources, items } = inbox;
  const action = (label: string, input: Omit<AgendaInput, "rev">): Action => ({
    label,
    run: () => save({ agendaChange: { ...input, rev } }),
  });
  const when = (value: string | number) =>
    new Date(value).toLocaleString(locale, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  const agents = new Map([[inbox.agentId, inbox.agent]]);
  for (const s of sources) if (s.agent) agents.set(s.agentId, s.agent);
  const agentId = agents.has(filter) ? filter : undefined;
  const visible = items.filter((i) => (!agentId || i.agentId === agentId) && (i.status !== "open") === history);
  const all = t("agendaAlerts.all");
  const actions = [
    inbox.paused
      ? action(t("agendaAlerts.resume"), { op: "resume" })
      : action(t("agendaAlerts.pause"), { op: "pause" }),
  ];
  if (!inbox.paused && sources.some((s) => s.selected)) actions.push(action(t("agendaAlerts.check"), { op: "check" }));
  if (inbox.canUndo) actions.push(action(t("agendaAlerts.undo"), { op: "undo" }));
  rows.push({ id: "sources", label: t("agendaAlerts.sources"), actions });
  for (const s of sources) {
    const detail = [
      t(`agendaAlerts.${s.kind}`),
      s.label,
      s.agent,
      s.unavailable && t("agendaAlerts.unavailable"),
      s.checked && t("agendaAlerts.checked") + " " + when(s.checked),
    ];
    rows.push({
      id: s.id + s.agentId,
      label: detail.filter(Boolean).join(" · "),
      actions: [
        s.selected
          ? action(t("agendaAlerts.remove"), { op: "remove", id: s.id })
          : action(t("agendaAlerts.select"), { op: "select", id: s.id, agentId: s.agentId }),
      ],
    });
  }
  if (agents.size > 1)
    rows.push({
      id: "agents",
      label: agents.get(filter) ?? all,
      actions: [["", all] as const, ...agents].map(([key, label]) => ({ key, label, run: () => setFilter(key) })),
    });
  const view = [
    { label: history ? t("agendaAlerts.open") : t("agendaAlerts.history"), run: () => setHistory(!history) },
  ];
  if (!history && visible.length)
    view.push(
      action(t("agendaAlerts.old"), { op: "clear", olderOnly: true, agentId }),
      action(t("agendaAlerts.clear"), { op: "clear", agentId }),
    );
  rows.push({
    id: "view",
    label: visible.length
      ? (history ? t("agendaAlerts.history") : t("agendaAlerts.open")) + " · " + visible.length
      : t("agendaAlerts.empty"),
    actions: view,
  });
  for (const i of visible) {
    const id = i.id;
    const state =
      i.status === "done"
        ? t("agendaAlerts.done")
        : i.status === "dismiss"
          ? t("agendaAlerts.dismiss")
          : i.until
            ? "⏱ " + when(i.until)
            : "";
    rows.push({
      id,
      label: [
        t(`agendaAlerts.${i.kind}`),
        i.urgent && t("agendaAlerts.flagged"),
        i.title,
        when(i.at),
        sources.find((s) => s.selected && s.id === i.source)?.label,
        agents.get(i.agentId),
        state,
      ]
        .filter(Boolean)
        .join(" · "),
      actions: history
        ? [action(t("agendaAlerts.restore"), { op: "restore", id })]
        : [
            action(t("agendaAlerts.done"), { op: "done", id }),
            action(t("agendaAlerts.snooze"), { op: "snooze", id, hours: 1 }),
            action(t("agendaAlerts.tomorrow"), { op: "snooze", id, hours: 24 }),
            action(t("agendaAlerts.dismiss"), { op: "dismiss", id }),
          ],
    });
  }
  return rows;
}

export interface KeplerPrefs {
  agendaInbox?: AgendaInbox;
  weekOff: boolean;
  /** The weekly card's day. 0 = Sunday. */
  day: number;
  /** In the workspace's time zone (`timezone`). */
  weekHour: number;
  dayOff: boolean;
  /** In the person's own time zone (`dayTimezone`). */
  dayHour: number;
  digestOff: boolean;
  remindOff: boolean;
  agendaLevel?: number;
  /** "Learns from your conversations", off. Absent from an older server: on. */
  learnOff: boolean;
  timezone: string;
  dayTimezone: string;
  /** The switches whose feature the server has. None from an older server. */
  switches: KeplerSwitch[];
  /** The server is from before the two cards were told apart: it keeps one card and is saved with `legacyPatch`. */
  legacy?: boolean;
}

export type KeplerPrefsPatch = Partial<
  Omit<KeplerPrefs, "agendaInbox" | "timezone" | "dayTimezone" | "switches" | "legacy">
> & { agendaChange?: AgendaInput };

/** What a server from before the two cards takes: one switch, the daily card in place of the weekly, one hour. */
export interface LegacyPrefsPatch {
  off?: boolean;
  daily?: boolean;
  day?: number;
  hour?: number;
}

/** The daily card or the weekly one. */
export type TeamWeekPeriod = "day" | "week";

/**
 * The server's answer as the apps read it. A server from before the two cards were told apart answers `off`, `daily`
 * and one `hour`: off stops both, daily is the daily card in place of the weekly.
 */
export function keplerPrefsOf(raw: unknown): KeplerPrefs {
  const r = (raw ?? {}) as Partial<KeplerPrefs> & { off?: boolean; daily?: boolean; hour?: number };
  const timezone = r.timezone ?? "UTC";
  return {
    ...(r.agendaInbox ? { agendaInbox: r.agendaInbox } : {}),
    weekOff: r.weekOff ?? (r.off === true || r.daily === true),
    day: r.day ?? 5,
    weekHour: r.weekHour ?? r.hour ?? 17,
    dayOff: r.dayOff ?? (r.off === true || r.daily !== true),
    dayHour: r.dayHour ?? r.hour ?? 9,
    digestOff: r.digestOff === true,
    remindOff: r.remindOff === true,
    ...(typeof r.agendaLevel === "number" ? { agendaLevel: r.agendaLevel } : {}),
    learnOff: r.learnOff === true,
    timezone,
    dayTimezone: r.dayTimezone ?? timezone,
    switches: Array.isArray(r.switches) ? r.switches : [],
    ...(r.weekOff === undefined ? { legacy: true } : {}),
  };
}

/**
 * A save as a server from before the two cards takes it. That server would drop the new fields and answer as if it
 * had saved, so a switch would snap back with no error. It keeps one card: stopping either stops it, starting one
 * picks which comes, and its one hour is of that card.
 */
export function legacyPatch(patch: KeplerPrefsPatch): LegacyPrefsPatch {
  const hour = patch.dayHour ?? patch.weekHour;
  return {
    ...(patch.day === undefined ? {} : { day: patch.day }),
    ...(hour === undefined ? {} : { hour }),
    ...(patch.weekOff === true || patch.dayOff === true
      ? { off: true }
      : patch.dayOff === false
        ? { off: false, daily: true }
        : patch.weekOff === false
          ? { off: false, daily: false }
          : {}),
  };
}

/** Whether that card comes to this person: the daily to anyone who has it on, the weekly to administrators. */
export const teamWeekOn = (prefs: Pick<KeplerPrefs, "weekOff" | "dayOff">, period: TeamWeekPeriod, admin: boolean) =>
  period === "day" ? !prefs.dayOff : admin && !prefs.weekOff;

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

type Say = (key: string, options?: Record<string, unknown>) => string;

/** "Toda sexta às 17:00" for the weekly card, "Todo dia às 9:00" for the daily, in the reader's language. */
export function teamWeekWhen(
  t: TFunction,
  locale: string,
  prefs: Pick<KeplerPrefs, "day" | "weekHour" | "dayHour">,
  period: TeamWeekPeriod,
) {
  const day = period === "day" ? "day" : (DAYS[prefs.day] ?? "fri");
  const hour = period === "day" ? prefs.dayHour : prefs.weekHour;
  return (t as unknown as Say)(`teamWeek.every.${day}`, { time: hourText(locale, hour) });
}
