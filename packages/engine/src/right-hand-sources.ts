import { and, type Database, eq, isNull, schema } from "@cyryx-orbit/db";
import { canTalkTo, speakerFor } from "./audience";
import { composioServiceOf, composioSession } from "./connectors/composio";
import { type ConnectorDeps, toolPrefixOfConnection } from "./connectors/connections";
import { customScope } from "./connectors/custom";
import { exposedToolName } from "./connectors/mcp";
import { sha256 } from "./crypto";
import { composioUserId, MAIL_SCOPES, type MailDeps, mailSlugs, openAccount, orgMailAccounts } from "./mail/accounts";
import { agentMailPolicy } from "./mail/policies";
import { messageRefusal } from "./mail/tools";
import { freshGrantedKeys, toolAccess } from "./tools/scopes";

export type SourceDeps = { db: Database; mail?: MailDeps["mail"]; connectors?: ConnectorDeps };
export type AgendaEntry = {
  id: string;
  kind: "mail" | "meeting" | "task";
  title: string;
  at: string;
  source: string;
  agentId: string;
  urgent?: boolean;
};
export type Reader = {
  id: string;
  kind: "mail" | "meeting";
  label: string;
  agentId: string;
  agent: string;
  binding: string;
  read: (deps: SourceDeps, now: Date) => Promise<AgendaEntry[]>;
};
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const title = (v: unknown) =>
  text(v)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: remove ASCII controls from provider titles before display.
    .replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, " ")
    .slice(0, 120);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const DAY = 86400000;

// Keep a provider's stable id across reschedules. Never store a body, guest list, link or provider id.
export function calendarEntries(raw: unknown, source: string, agentId: string, now: Date, outlook: boolean) {
  const envelope = obj(raw);
  const data = obj(envelope.data ?? raw);
  const values = data.items ?? data.value ?? data.events ?? envelope.data ?? raw;
  if (!Array.isArray(values)) throw new Error("Unexpected calendar response");
  const rows: AgendaEntry[] = [];
  for (const v of values) {
    const e = obj(v);
    const start = obj(e.start);
    const response = obj(e.responseStatus);
    const guests = Array.isArray(e.attendees) ? e.attendees.map(obj) : [];
    const when = text(start.dateTime);
    const zoned = /(?:Z|[+-]\d\d:\d\d)$/i.test(when) ? when : start.timeZone === "UTC" ? when + "Z" : "";
    const at = Date.parse(zoned);
    if (
      !text(e.id) ||
      !Number.isFinite(at) ||
      at <= +now ||
      at > +now + 2 * DAY ||
      e.status === "cancelled" ||
      e.isCancelled ||
      e.isAllDay ||
      start.date ||
      (e.eventType && e.eventType !== "default") ||
      e.showAs === "oof" ||
      ["private", "confidential"].includes(text(e.visibility)) ||
      ["private", "confidential", "personal"].includes(text(e.sensitivity)) ||
      response.response === "declined" ||
      guests.some((g) => g.self && g.responseStatus === "declined") ||
      !guests.some(
        (g) =>
          !g.self &&
          !g.resource &&
          g.type !== "resource" &&
          g.responseStatus !== "declined" &&
          obj(g.status).response !== "declined",
      )
    )
      continue;
    rows.push({
      id: sha256(source + ":" + text(e.id)),
      kind: "meeting",
      agentId,
      source,
      title: title(outlook ? e.subject : e.summary),
      at: new Date(at).toISOString(),
    });
  }
  return rows.sort((a, b) => a.at.localeCompare(b.at)).slice(0, 10);
}

// Resolve grants on every read, including after network I/O. The caller never supplies a provider account or URL.
export async function agendaReaders(db: Database, orgId: string, userId: string): Promise<Reader[]> {
  const { agents, connectorConnections: c, customTools: t } = schema;
  const speaker = await speakerFor(db, orgId, userId);
  const accounts = await orgMailAccounts(db, orgId);
  const slugs = mailSlugs(accounts.filter((a) => a.address));
  const boxes = accounts.filter(
    (a) =>
      a.createdByUserId === userId &&
      a.status === "active" &&
      a.address &&
      !a.askActions.includes("read") &&
      !a.offActions.includes("read"),
  );
  const calendars = await db
    .select({ connection: c, name: t.name })
    .from(c)
    .innerJoin(t, and(eq(c.id, t.connectionId), eq(c.orgId, t.orgId)))
    .where(
      and(eq(c.orgId, orgId), eq(c.status, "active"), isNull(c.revokedAt), isNull(t.removedAt), eq(t.access, "read")),
    )
    .then((rows) =>
      rows.filter(({ connection: x, name }) => {
        if (!x.composioAccountId || (x.ownerUserId && x.ownerUserId !== userId)) return false;
        const kit = composioServiceOf(x.serverUrl)?.way.toolkit;
        return (
          (kit === "googlecalendar" && name === "events_list") || (kit === "outlook" && name === "get_calendar_view")
        );
      }),
    );
  if (!boxes.length && !calendars.length) return [];
  const result: Reader[] = [];
  const people = await db
    .select()
    .from(agents)
    .where(and(eq(agents.orgId, orgId), isNull(agents.archivedAt)));
  for (const agent of people) {
    if (!canTalkTo(agent, userId, speaker)) continue;
    const agentId = agent.id;
    const grants = await freshGrantedKeys(db, orgId, agentId);
    const allows = (connectionId: string, scope: string, name: string) =>
      ["granted", "inherited"].includes(toolAccess(grants, { connectionId, scope, name }));
    for (const box of boxes) {
      const id = box.id;
      if (!allows(id, MAIL_SCOPES.read, "mail_" + slugs.get(id) + "_search")) continue;
      const policy = await agentMailPolicy(db, orgId, agentId, id);
      result.push({
        id,
        agentId,
        agent: agent.name,
        label: box.address,
        kind: "mail",
        binding: sha256(JSON.stringify([box.externalAccountId, box.updatedAt, policy])),
        async read(deps, now) {
          if (!deps.connectors) throw new Error("Mail unavailable");
          const provider = await openAccount({ ...deps.connectors, db, mail: deps.mail }, box);
          try {
            const since = +now - Math.min(policy.windowDays ?? 7, 7) * DAY;
            const rows = await provider.search({
              folder: policy.folders[0] || undefined,
              limit: 20,
              unreadOnly: true,
              since: new Date(since).toISOString(),
            });
            return rows
              .filter(
                (m) =>
                  m.unread &&
                  m.id &&
                  Date.parse(m.date) >= since &&
                  Date.parse(m.date) <= +now &&
                  !messageRefusal(policy, m, now),
              )
              .slice(0, 20)
              .map((m) => ({
                id: sha256(id + ":" + m.id),
                source: id,
                agentId,
                kind: "mail" as const,
                title: title(m.subject),
                at: new Date(m.date).toISOString(),
                urgent: !!m.flagged,
              }));
          } finally {
            await provider.close().catch(() => {});
          }
        },
      });
    }
    for (const { connection: x, name } of calendars) {
      const id = x.id;
      const service = composioServiceOf(x.serverUrl);
      const account = x.composioAccountId;
      if (
        !service ||
        !account ||
        !allows(id, customScope(id, "read"), exposedToolName(toolPrefixOfConnection(x), name))
      )
        continue;
      result.push({
        id,
        agentId,
        agent: agent.name,
        label: x.label,
        kind: "meeting",
        binding: sha256(account + ":" + x.serverUrl),
        async read(deps, now) {
          const client = deps.connectors?.composio?.client;
          if (!client) throw new Error("Calendar unavailable");
          const session = composioSession(client, service, {
            connectedAccountId: account,
            userId: composioUserId(orgId, x.ownerUserId),
            toolkit: service.way.toolkit,
          });
          const outlook = service.way.toolkit === "outlook";
          const from = now.toISOString(),
            to = new Date(+now + 2 * DAY).toISOString();
          const tool = (await session.listTools()).find((t) => t.name === name);
          if (!tool || tool.destructiveHint) throw new Error("Calendar unavailable");
          const fields = obj(tool.inputSchema?.properties);
          const args = outlook
            ? { start_datetime: from, end_datetime: to, user_id: "me" }
            : "time_min" in fields
              ? {
                  calendar_id: "primary",
                  time_min: from,
                  time_max: to,
                  single_events: true,
                  max_results: 10,
                  order_by: "startTime",
                }
              : {
                  calendarId: "primary",
                  timeMin: from,
                  timeMax: to,
                  singleEvents: true,
                  maxResults: 10,
                  orderBy: "startTime",
                };
          const response = await session.callTool(name, args);
          if (response.isError) throw new Error("Calendar unavailable");
          return calendarEntries(response.data, id, agentId, now, outlook);
        },
      });
    }
  }
  return result;
}
