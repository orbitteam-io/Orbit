import { createHmac, timingSafeEqual } from "node:crypto";
import { and, type Database, desc, eq, inArray, isNull, or, type SQL, schema, sql } from "@cyryx-orbit/db";
import { calendarRange } from "./calendar";
import { CONFIDENTIAL_STUB, confidentialThreadSql } from "./confidential";
import { holdsSecret, looksLikeSecret } from "./context/items";
import { ConflictError, ForbiddenError, ValidationError } from "./errors";
import { userVisibleChannels } from "./search";
import { freshGrantedKeys, isAllowed, toolAccess } from "./tools/scopes";
import { neutralizeUntrusted } from "./untrusted";
import { wikiPageRunVisibleSql } from "./wiki-links";

type Scope = { orgId: string; userId: string; agentId: string; target: string };
export type LensSource = "wiki" | "message" | "event";
export type LensReference = {
  source: LensSource;
  id: string;
  offset: number;
  occurrence: string;
  until: number;
  proof: string;
};
type Row = { id: string; title: string; body: string; version: string; occurrence: string };
const { wikiPages: w, messages: m, channels: c, channelMembers: cm, calendarEvents: e } = schema;
const minute = 60_000,
  day = 1440 * minute;
const ttl = 5 * minute;
const excerptSize = 640;
const refused = () =>
  new ConflictError("The source changed or is no longer available. Choose it again.", "lens.source_changed");
const tools = {
  wiki: [
    { name: "search_wiki", scope: "wiki:read" },
    { name: "read_wiki_page", scope: "wiki:read" },
  ],
  message: [
    { name: "search_context", scope: "context:read" },
    { name: "read_conversation", scope: "context:read" },
  ],
  event: [{ name: "list_events", scope: "calendar:read" }],
};

/** Source reads are deliberately narrower than unrestricted workspace search. These local queries never
 * embed the term, enqueue a job, invoke a model or load linked attachments. Recheck the agent's grants
 * (including per-tool denials) on every lookup and immediately before supplying evidence to the gateway. */
async function read(
  db: Database,
  scope: Scope,
  source: LensSource,
  options: { query: string } | { id: string; occurrence: string },
): Promise<Row[]> {
  const { orgId, userId, agentId } = scope;
  const granted = await freshGrantedKeys(db, orgId, agentId);
  if (!tools[source].every((tool) => isAllowed(toolAccess(granted, tool))))
    throw new ForbiddenError("This Orbi cannot read that source.");
  const q = "query" in options ? options.query : undefined;
  const id = "id" in options ? options.id : undefined;
  const matches = (column: SQL) => (q ? sql`${column} ilike ${"%" + q.replace(/[%_\\]/g, "\\$&") + "%"}` : undefined);
  if (source === "wiki") {
    const found = await db
      .select({ id: w.id, title: w.title, folder: w.folder, version: w.version, body: w.body, updatedAt: w.updatedAt })
      .from(w)
      .where(
        and(
          eq(w.orgId, orgId),
          isNull(w.deletedAt),
          id ? eq(w.id, id) : undefined,
          wikiPageRunVisibleSql({ agentId, personId: userId, channelId: null }),
          or(matches(sql`${w.title}`), matches(sql`${w.body}`)),
        ),
      )
      .orderBy(desc(w.updatedAt), desc(w.id))
      .limit(8);
    return found.map((p) => ({
      id: p.id,
      title: [p.folder, p.title].filter(Boolean).join(" / "),
      version: "v" + p.version + " · " + p.updatedAt.toISOString(),
      body: p.body,
      occurrence: "",
    }));
  }
  if (source === "message") {
    const visible = await userVisibleChannels(db, orgId, userId);
    if (!visible.length) return [];
    // Public conversations only, and the Orbi must itself be a current member. No notices, DMs,
    // private or confidential threads, attachment metadata or archived/deleted content.
    const rows = await db
      .select({ id: m.id, name: c.name, body: m.body, edited: m.editedAt, at: m.createdAt })
      .from(m)
      .innerJoin(c, and(eq(m.channelId, c.id), eq(c.orgId, orgId)))
      .innerJoin(cm, and(eq(cm.channelId, c.id), eq(cm.orgId, orgId), eq(cm.agentId, agentId)))
      .where(
        and(
          eq(m.orgId, orgId),
          inArray(c.id, visible),
          eq(c.kind, "channel"),
          eq(c.visibility, "public"),
          isNull(c.archivedAt),
          isNull(m.deletedAt),
          isNull(m.threadId),
          eq(m.authorType, "person"),
          sql`${m.meta}->>'notice' is null and ${m.meta}->>'sealedBody' is null and ${m.meta}->>'confidential' is null`,
          sql`not ${confidentialThreadSql(sql`${m.orgId}`, sql`${m.id}`)}`,
          sql`${m.body} <> ${CONFIDENTIAL_STUB}`,
          sql`${m.createdAt} >= ${new Date(Date.now() - 90 * day)}`,
          id ? eq(m.id, id) : undefined,
          matches(sql`${m.body}`),
        ),
      )
      .orderBy(desc(m.createdAt), desc(m.id))
      .limit(8);
    return rows.map((r) => ({
      id: r.id,
      title: "#" + r.name,
      version: (r.edited ?? r.at).toISOString(),
      body: r.body,
      occurrence: "",
    }));
  }
  const now = Date.now();
  const range = await calendarRange(
    { db },
    userId,
    orgId,
    new Date(now - 30 * day).toISOString(),
    new Date(now + 60 * day).toISOString(),
  );
  // Only include an occurrence attended by both the person and the Orbi. Suppress meeting URLs,
  // descriptions, location and the attendee list. Do not reveal names from private free/busy lookups.
  const events = range.events
    .filter(
      (r) =>
        ("id" in options
          ? r.id === options.id && r.start === options.occurrence
          : r.title.toLowerCase().includes(options.query.toLowerCase())) &&
        r.rsvp.some((a) => a.type === "agent" && a.id === agentId && a.status !== "declined") &&
        r.rsvp.some((a) => a.type === "person" && a.id === userId && a.status !== "declined"),
    )
    .slice(0, 8);
  if (!events.length) return [];
  const stamps = await db
    .select({ id: e.id, updated: e.updatedAt })
    .from(e)
    .where(
      and(
        eq(e.orgId, orgId),
        isNull(e.deletedAt),
        inArray(
          e.id,
          events.map((x) => x.id),
        ),
      ),
    );
  return events.flatMap((r) => {
    const stamp = stamps.find((s) => s.id === r.id);
    return stamp
      ? [
          {
            id: r.id,
            title: r.title,
            body: r.start + " – " + r.end + " · " + r.timezone,
            version: stamp.updated.toISOString(),
            occurrence: r.start,
          },
        ]
      : [];
  });
}

function render(scope: Scope, secret: string, source: LensSource, row: Row, offset: number, until: number) {
  const title = neutralizeUntrusted(row.title).slice(0, 240);
  const text = row.body.slice(offset, offset + excerptSize);
  const excerpt = neutralizeUntrusted((offset ? "…" : "") + text + (offset + text.length < row.body.length ? "…" : ""));
  // Also check the visible form of the preview. Zero-width characters can split a credential.
  // Normalize only for detection so the displayed excerpt still matches the submitted text.
  const visible = (title + "\n" + excerpt).normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}/gu, "");
  if (looksLikeSecret(visible) || holdsSecret(new TextEncoder().encode(row.title + "\n" + row.body))) return;
  const version = row.version;
  const proof = createHmac("sha256", secret)
    .update(
      JSON.stringify([
        scope.orgId,
        scope.userId,
        scope.agentId,
        scope.target,
        source,
        row.id,
        row.occurrence,
        version,
        title,
        offset,
        excerpt,
        until,
      ]),
    )
    .digest("hex");
  return { title, version, excerpt, ref: { source, id: row.id, occurrence: row.occurrence, offset, until, proof } };
}
export async function lookupRecords(db: Database, scope: Scope, secret: string, source: LensSource, query: string) {
  const q = query.trim();
  if (!secret || q.length < 2 || q.length > 120 || /[\p{Cc}\p{Cf}]/u.test(q))
    throw new ValidationError("Use a short search term.");
  const rows = await read(db, scope, source, { query: q });
  const until = Date.now() + ttl;
  const results = rows.flatMap((row) => {
    const match = row.body.toLowerCase().indexOf(q.toLowerCase());
    const at = Math.max(0, match - 120);
    const record = render(scope, secret, source, row, at, until);
    return record ? [record] : [];
  });
  return { results };
}

/** A reference is a short-lived commitment to one preview. Reconstruct it from the current row.
 * The request never supplies the excerpt, the title or its version. A valid signature grants no read access. */
export async function reviewedRecord(db: Database, scope: Scope, secret: string, ref: LensReference) {
  const now = Date.now();
  if (!secret || ref.until <= now || ref.until > now + ttl || !/^[a-f0-9]{64}$/.test(ref.proof)) throw refused();
  const rows = await read(db, scope, ref.source, { id: ref.id, occurrence: ref.occurrence });
  const row = rows.find((r) => r.id === ref.id && r.occurrence === ref.occurrence);
  if (!row) throw refused();
  const current = render(scope, secret, ref.source, row, ref.offset, ref.until);
  if (
    !current ||
    !timingSafeEqual(Buffer.from(current.ref.proof, "hex"), Buffer.from(ref.proof, "hex")) ||
    ref.until <= Date.now()
  )
    throw refused();
  return [current.title, current.version, current.excerpt].join("\n");
}
