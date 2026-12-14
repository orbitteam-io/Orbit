import { and, type Database, desc, eq, gte, inArray, like, schema, sql } from "@cyryx-orbit/db";
import {
  ConflictError,
  canTalkTo,
  ForbiddenError,
  getAgent,
  holdsSecret,
  listAgents,
  looksLikeSecret,
  NotFoundError,
  requireChangePermission,
  requirePermission,
  sha256,
  speakerOf,
  TooManyError,
  ValidationError,
} from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { scrubExpiredChannelText } from "../../channel-expiry";
import { type AppDeps, body, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";
import { pilotEnabled, pilotWorkspace } from "./master-flags";
import {
  channelArea as area,
  channelInstallations,
  installationKey,
  memberSince,
  type Receipt,
} from "./master-meeting-channel";
import {
  actorLinks,
  reviewCommand,
  reviewLinkView,
  reviewPrivate,
  reviewResult,
  reviewSettings,
  reviewSummary,
  threadRef,
} from "./master-meeting-review";

export { meetingChannelRoutes } from "./master-meeting-channel";

const records = schema.orbitRecords;
const path = "/organizations/{orgId}/master/meetings";
const tags = ["Meetings"];
const meetingKey = z.string().regex(/^meeting\.[a-f0-9]{64}$/);
const provider = z.enum(["teams", "zoom", "meet"]);
const mode = z.enum(["import", "rehearsal"]);
const state = z.enum(["review", "waiting", "admitted", "declined", "removed", "left", "cancelled"]);
type State = z.infer<typeof state>;
const command = z.enum(["admit", "decline", "remove", "leave", "cancel", "erase"]);
const note = z
  .object({
    summary: z.string().trim().min(1).max(4000),
    actions: z.string().trim().max(2500),
    decisions: z.string().trim().max(2500),
    sourceHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
  })
  .strict();
const rowData = z.object({
  kind: z.literal("occurrence"),
  agentId: z.uuid(),
  provider,
  startsAt: z.iso.datetime(),
  mode,
  state,
  series: z.boolean(),
  title: z.string().trim().min(1).max(120),
  policyAcceptedAt: z.iso.datetime(),
  note: note.nullable(),
  reviewedAt: z.iso.datetime().nullable(),
});
const rowView = rowData.extend({ key: meetingKey, version: z.number().int() });
const start = z
  .object({
    kind: z.literal("start"),
    agentId: z.uuid(),
    title: rowData.shape.title,
    mode,
    startsAt: z.iso.datetime(),
    series: z.boolean(),
    link: z.string().trim().max(1800),
    authorized: z.literal(true),
  })
  .strict();
const target = { key: meetingKey, version: z.number().int().min(1) };
const change = z.object({ ...target, kind: z.literal("change"), command }).strict();
const save = z.object({ ...target, kind: z.literal("save"), note, authorized: z.literal(true) }).strict();
const edit = z.discriminatedUnion("kind", [start, change, save]);
type Edit = z.infer<typeof edit>;
type RowData = z.infer<typeof rowData>;
const receiptView = z.object({
  id: z.string(),
  provider: z.enum(["slack", "teams"]),
  agentId: z.uuid(),
  direct: z.boolean(),
  threadRef: z.string(),
  at: z.iso.datetime(),
  attachments: z.boolean(),
  review: reviewSummary.optional(),
});
const overview = z.object({
  teamEnabled: z.boolean(),
  agents: z.array(z.object({ id: z.uuid(), name: z.string() })),
  meetings: z.array(rowView),
  inbox: z.array(receiptView),
  reviewLinks: z.array(reviewLinkView),
});
const whereKey = (orgId: string, key: string) =>
  and(eq(records.orgId, orgId), eq(records.area, area), eq(records.key, key));

// Query, passcode, and full link never enter the ledger.
export function roomIdentity(link: string): { provider: z.infer<typeof provider>; ref: string } {
  const invalid = () => new ValidationError("Use a meeting link from Meet, Teams or Zoom", "meeting.link");
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw invalid();
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) throw invalid();
  const { hostname, path } = { hostname: url.hostname, path: url.pathname.replace(/\/$/, "") };
  if (hostname === "meet.google.com" && /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/i.test(path))
    return { provider: "meet", ref: path.toLowerCase() };
  if (hostname === "zoom.us" || hostname.endsWith(".zoom.us")) {
    const room = /^\/(?:j|wc\/join)\/([0-9]{9,11})$/.exec(path);
    if (room?.[1]) return { provider: "zoom", ref: room[1] };
  }
  if (hostname === "teams.microsoft.com" || hostname === "teams.live.com") {
    const room = /^\/(?:l\/meetup-join\/([A-Za-z0-9_.:@%+-]{4,1000})\/0|meet\/(\d{6,25}))$/.exec(path);
    const raw = room?.[1] ?? room?.[2];
    if (raw) {
      let ref: string;
      try {
        ref = decodeURIComponent(raw);
      } catch {
        throw invalid();
      }
      if (/^[A-Za-z0-9_.:@+-]{4,1000}$/.test(ref)) return { provider: "teams", ref: `${hostname}/${ref}` };
    }
  }
  throw invalid();
}

export function transition(state: State, op: Exclude<z.infer<typeof command>, "erase">): State {
  if (state === "waiting") {
    if (op === "admit") return "admitted";
    if (op === "decline") return "declined";
    if (op === "cancel") return "cancelled";
  }
  if (state === "admitted") {
    if (op === "remove") return "removed";
    if (op === "leave") return "left";
  }
  throw new ConflictError("This meeting has changed or ended", "meeting.closed");
}

function safeText(...values: string[]) {
  for (const value of values) {
    if (
      looksLikeSecret(value) ||
      holdsSecret(new TextEncoder().encode(value)) ||
      /[\p{Cc}\p{Cf}]/u.test(value.replace(/[\r\n\t]/g, "")) ||
      /[?&](pwd|passcode|token|access_token|key|p)=/i.test(value)
    )
      throw new ValidationError("Remove credentials and hidden characters before saving", "meeting.sensitive");
  }
}

async function usable(db: Database, userId: string, orgId: string, agentId: string) {
  const membership = await requireChangePermission(db, userId, orgId, "read");
  const agent = await getAgent(db, orgId, agentId);
  if (!agent || agent.builtin || agent.archivedAt || !canTalkTo(agent, userId, speakerOf(membership)))
    throw new ForbiddenError();
}

async function update(deps: AppDeps, userId: string, orgId: string, op: Edit) {
  if (!(await deps.adapters.rateLimiter.consume(`meeting:${orgId}:${userId}`, { limit: 60, windowMs: 60_000 })).allowed)
    throw new TooManyError("Please wait before changing another record");
  return deps.db.transaction(async (tx) => {
    const since = await memberSince(tx, orgId, userId);
    const now = new Date();
    if (op.kind === "start") {
      await usable(tx, userId, orgId, op.agentId);
      safeText(op.title);
      const { provider, ref } = roomIdentity(op.link);
      const startsAt = new Date(op.startsAt);
      startsAt.setUTCSeconds(0, 0);
      if (op.mode === "import" && startsAt > now)
        throw new ValidationError("Only past meetings can be imported", "meeting.future");
      const key = `meeting.${sha256(JSON.stringify([orgId, op.agentId, provider, ref, startsAt.toISOString(), op.mode]))}`;
      const data: RowData = {
        kind: "occurrence",
        agentId: op.agentId,
        title: op.title,
        provider,
        startsAt: startsAt.toISOString(),
        mode: op.mode,
        state: op.mode === "import" ? "review" : "waiting",
        series: op.series,
        policyAcceptedAt: now.toISOString(),
        note: null,
        reviewedAt: null,
      };
      const [created] = await tx
        .insert(records)
        .values({ orgId, area, key, ownerId: userId, data })
        .onConflictDoNothing()
        .returning({ key: records.key });
      if (!created) {
        const [existing] = await tx.select().from(records).where(whereKey(orgId, key));
        if (existing?.ownerId !== userId || existing.createdAt < since || !rowData.safeParse(existing.data).success)
          throw new ConflictError("This occurrence is unavailable", "meeting.unavailable");
      }
      return { key, repeated: !created };
    }
    await requireChangePermission(tx, userId, orgId, "read");
    const clause = and(whereKey(orgId, op.key), eq(records.ownerId, userId), gte(records.createdAt, since));
    const [row] = await tx.select().from(records).where(clause).for("update");
    const parsed = rowData.safeParse(row?.data);
    if (!row || !parsed.success) throw new NotFoundError();
    const data = parsed.data;
    await usable(tx, userId, orgId, data.agentId);
    if (op.kind === "save") {
      if (data.state !== "review" && data.state !== "admitted")
        throw new ConflictError("No active review", "meeting.closed");
      safeText(op.note.summary, op.note.actions, op.note.decisions);
      if (data.note && JSON.stringify(op.note) === JSON.stringify(data.note)) return { key: op.key, repeated: true };
    }
    if (row.version !== op.version) throw new ConflictError("Refresh to load the current version", "meeting.version");
    if (op.kind === "save") {
      data.note = op.note;
      data.reviewedAt = now.toISOString();
    } else if (op.command !== "erase") {
      data.state = transition(data.state, op.command);
    }
    const erase = op.kind === "change" && op.command === "erase";
    // Retain a tombstone only to block accidental resurrection of a deleted occurrence.
    await tx
      .update(records)
      .set({ version: row.version + 1, updatedAt: now, data: erase ? { kind: "erased" } : data })
      .where(clause);
    return { key: op.key, repeated: false };
  });
}
async function read(deps: AppDeps, userId: string, orgId: string) {
  return deps.db.transaction(async (tx) => {
    const since = await memberSince(tx, orgId, userId);
    const viewer = speakerOf(await requirePermission(tx, userId, orgId, "read"));
    const agents = (await listAgents(tx, userId, orgId))
      .filter((a) => !a.deletedAt && !a.builtin && canTalkTo(a, userId, viewer))
      .map(({ id, name }) => ({ id, name }));
    const visible = new Set(agents.map((a) => a.id));
    const own = and(
      eq(records.orgId, orgId),
      eq(records.area, area),
      eq(records.ownerId, userId),
      gte(records.createdAt, since),
    );
    const rows = await tx
      .select()
      .from(records)
      .where(and(own, like(records.key, "meeting.%"), sql<boolean>`${records.data}->>'kind' = 'occurrence'`))
      .orderBy(desc(records.updatedAt))
      .limit(75);
    const meetings = rows.flatMap((r) => {
      const parsed = rowData.safeParse(r.data);
      return parsed.success && visible.has(parsed.data.agentId)
        ? [{ key: r.key, version: r.version, ...parsed.data }]
        : [];
    });
    await scrubExpiredChannelText(tx, { owner: { orgId, userId }, batch: 100 });
    const inbox: z.infer<typeof receiptView>[] = [];
    let reviewLinks: z.infer<typeof reviewLinkView>[] = [];
    const links = channelInstallations(
      deps.config.ORBIT_LOCAL_PROFILE !== "private" &&
        pilotWorkspace(deps.config, orgId) &&
        pilotEnabled(deps.config, "ingest")
        ? deps.config.ORBIT_CHANNEL_INSTALLATIONS
        : undefined,
    ).filter((i) => i.orgId === orgId && visible.has(i.agentId) && i.bindings.some((b) => b.userId === userId));
    if (links.length) {
      const states = await tx
        .select()
        .from(records)
        .where(and(eq(records.orgId, orgId), eq(records.area, area), inArray(records.key, links.map(installationKey))));
      const active = new Set(states.filter((r) => (r.data as { active: boolean }).active).map((r) => r.key));
      const disabled = new Set(states.filter((r) => !(r.data as { active: boolean }).active).map((r) => r.key));
      const candidates = links
        .filter((i) => !disabled.has(installationKey(i)))
        .flatMap((i) => actorLinks(i, installationKey(i), userId, since));
      reviewLinks = await reviewSettings(tx, orgId, userId, candidates);
      const receipts = await tx
        .select()
        .from(records)
        .where(and(own, like(records.key, "receipt.%")))
        .orderBy(desc(records.createdAt))
        .limit(100);
      for (const row of receipts) {
        const r = row.data as Receipt;
        if (
          !active.has(r.installation) ||
          !links.some(
            (i) =>
              installationKey(i) === r.installation &&
              (r.direct || i.conversations.includes(r.conversation)) &&
              i.bindings.some((b) => b.userId === userId && sha256(b.actor) === r.actorHash),
          )
        )
          continue;
        const { provider, agentId, direct, at, attachments } = r;
        const grant = reviewLinks.find((x) => x.scope === r.review?.scope && x.version === r.review?.consentVersion);
        const review =
          grant?.expiresAt && r.review && r.review.expiresAt === grant.expiresAt
            ? { scope: grant.scope, expiresAt: grant.expiresAt, status: r.review.status, version: row.version }
            : undefined;
        inbox.push({ id: row.key, provider, agentId, direct, at, attachments, threadRef: threadRef(r), review });
      }
      inbox.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
    }
    return { agents, meetings, inbox, reviewLinks, teamEnabled: pilotEnabled(deps.config, "team") };
  });
}

export function meetingRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/:orgId/master/meetings", requireSession(deps.auth));
  app.openapi(
    createRoute({
      method: "get",
      path,
      tags,
      security,
      summary: "Private meeting notes and authorized channel receipts",
      request: { params: OrgParams },
      responses: { 200: json(overview), ...errors },
    }),
    async (c) => {
      c.header("Cache-Control", "no-store");
      return c.json(await read(deps, c.get("user").id, c.req.valid("param").orgId), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path,
      tags,
      security,
      summary: "Review a past meeting or rehearse admission without joining",
      request: { params: OrgParams, body: body(edit) },
      responses: { 200: json(z.object({ key: meetingKey, repeated: z.boolean() })), ...errors },
    }),
    async (c) => {
      c.header("Cache-Control", "no-store");
      return c.json(await update(deps, c.get("user").id, c.req.valid("param").orgId, c.req.valid("json")), 200);
    },
  );
  if (pilotEnabled(deps.config, "ingest") && deps.config.ORBIT_LOCAL_PROFILE !== "private") {
    app.use("/organizations/:orgId/master/meetings/inbox", requireSession(deps.auth));
    app.openapi(
      createRoute({
        method: "post",
        path: path + "/inbox",
        tags,
        security,
        summary: "Review private channel text and approve a local draft without sending",
        request: { params: OrgParams, body: body(reviewCommand) },
        responses: { 200: json(reviewResult), ...errors },
      }),
      async (c) => {
        c.header("Cache-Control", "no-store");
        const { orgId } = c.req.valid("param");
        const userId = c.get("user").id;
        const input = c.req.valid("json");
        const result = await reviewPrivate(deps, userId, orgId, input, (since) => {
          if (
            deps.config.ORBIT_LOCAL_PROFILE === "private" ||
            !pilotEnabled(deps.config, "ingest") ||
            !pilotWorkspace(deps.config, orgId)
          )
            return;
          const links = channelInstallations(deps.config.ORBIT_CHANNEL_INSTALLATIONS).filter((i) => i.orgId === orgId);
          return links
            .flatMap((i) => actorLinks(i, installationKey(i), userId, since))
            .find((l) => l.scope === input.scope);
        });
        return c.json(result, 200);
      },
    );
  }
  return app;
}
