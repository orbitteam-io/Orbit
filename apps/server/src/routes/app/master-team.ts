import { and, type Database, desc, eq, isNull, like, schema } from "@cyryx-orbit/db";
import {
  ACCESS_COLUMNS,
  agentRights,
  ConflictError,
  canTalkTo,
  ForbiddenError,
  NotFoundError,
  recordAudit,
  requirePermission,
  sha256,
  speakerOf,
  TooManyError,
  ValidationError,
  workRefusal,
} from "@cyryx-orbit/engine";
import { z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, requireSession } from "./context";
import { mountDesk } from "./master-desk";
import { pilotEnabled } from "./master-flags";
import { mountRounds } from "./master-rounds";
import { byteDigest, pptxType, reviewedDeck } from "./master-team-deck";
import {
  activeLesson,
  advance,
  checkFields,
  command,
  decide,
  download,
  type Lesson,
  latest,
  reminder,
  revise,
  sanitize,
  suggest,
  type Work,
} from "./master-team-domain";

const { orbitRecords: records, organizationMembers: members, users, agents } = schema;
const area = "team";
const scope = (orgId: string) => and(eq(records.orgId, orgId), eq(records.area, area));
const item = (orgId: string, key: string) => and(scope(orgId), eq(records.key, key));
const person = (orgId: string, userId: string) => and(eq(members.userId, userId), eq(members.orgId, orgId));
const activeAgents = (orgId: string) =>
  and(eq(agents.orgId, orgId), isNull(agents.deletedAt), isNull(agents.archivedAt), isNull(agents.builtin));
const agentInfo = { id: agents.id, name: agents.name, role: agents.role, ...ACCESS_COLUMNS };
const status = (message: string) => new ConflictError(message, "version_conflict");
const stale = () => status("This item changed. Reload before editing.");
const requireId = (value: string) => {
  if (!z.uuid().safeParse(value).success) throw new NotFoundError();
  return value;
};

async function access(tx: Database, orgId: string, userId: string, write = false) {
  const [member] = await tx
    .select({ outside: members.outsideOf, since: members.createdAt })
    .from(members)
    .where(person(orgId, userId))
    .for("share");
  if (!member) throw new ForbiddenError();
  const membership = await requirePermission(tx, userId, orgId, "read");
  if (write) {
    const refusal = workRefusal(membership.standing);
    if (refusal) throw refusal;
    if (!membership.permissions.has("assign_work")) throw new ForbiddenError();
  }
  return { membership, member };
}

export async function authorized(tx: Database, orgId: string, userId: string, agentId: string, write = false) {
  const { membership, member } = await access(tx, orgId, userId, write);
  if (member.outside !== null) throw new ForbiddenError();
  const [agent] = await tx
    .select(agentInfo)
    .from(agents)
    .where(and(activeAgents(orgId), eq(agents.id, agentId)))
    .for(write ? "update" : "share");
  if (!agent || !canTalkTo(agent, userId, speakerOf(membership))) throw new NotFoundError();
  const rights = agentRights(agent, userId, membership);
  const manager = rights.owns || rights.canManage;
  return {
    write: membership.permissions.has("assign_work"),
    manager,
    review: manager && membership.permissions.has("review_memory"),
    deliver: manager && membership.permissions.has("approve_actions"),
  };
}

type Inbox = {
  id: string;
  since: string;
  text: string;
  digest: string;
  at: string;
  fileDigest?: string;
  fingerprint?: string;
};
const basic = { id: members.userId, name: users.name, handle: members.handle, outside: members.outsideOf };
async function recipientOf(tx: Database, orgId: string, id: string) {
  const [target] = await tx
    .select({ ...basic, since: members.createdAt })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(person(orgId, id), isNull(users.deletionDueAt)))
    .for("share");
  if (!target) throw new NotFoundError("Recipient unavailable");
  await requirePermission(tx, id, orgId, "read");
  return {
    fingerprint: sha256(JSON.stringify([orgId, id, target.name, target.handle, target.outside, target.since])),
    since: target.since.toISOString(),
  };
}

async function lessonsOf(tx: Database, orgId: string, agentId: string) {
  const rows = await tx
    .select({ data: records.data, version: records.version })
    .from(records)
    .where(and(scope(orgId), like(records.key, `rule:${agentId}:%`)))
    .orderBy(desc(records.createdAt))
    .limit(100);
  return rows.map((r) => ({ ...(r.data as Lesson), version: r.version }));
}

export function teamRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  const root = "/organizations/:orgId/master/team";
  const detail = `${root}/:agentId`;
  if (pilotEnabled(deps.config, "desk") && deps.config.ORBIT_LOCAL_PROFILE !== "private") {
    mountDesk(app, deps, authorized);
    mountRounds(app, deps, authorized);
  }
  app.use(root, requireSession(deps.auth));
  app.use(detail, requireSession(deps.auth));
  app.get(root, async (c) => {
    const orgId = requireId(c.req.param("orgId"));
    const userId = c.get("user").id;
    c.header("Cache-Control", "no-store");
    return c.json(
      await deps.db.transaction(async (tx) => {
        const { membership, member } = await access(tx, orgId, userId);
        // A person who leaves and rejoins does not recover their old deliveries.
        const mine = await tx
          .select({ data: records.data })
          .from(records)
          .where(and(scope(orgId), like(records.key, "inbox:%"), eq(records.ownerId, userId)))
          .orderBy(desc(records.createdAt))
          .limit(100);
        const recipient = mine.some(({ data }) => (data as Inbox).fileDigest)
          ? await recipientOf(tx, orgId, userId)
          : null;
        const inbox = mine.flatMap(({ data }) => {
          const d = data as Inbox;
          if (d.fileDigest && (!recipient || d.fingerprint !== recipient.fingerprint)) return [];
          return d.since === member.since.toISOString() && d.digest === sha256(d.text)
            ? [
                {
                  id: d.id,
                  text: d.text,
                  at: d.at,
                  digest: d.digest,
                  ...(d.fileDigest ? { fileDigest: d.fileDigest } : {}),
                },
              ]
            : [];
        });
        const choices =
          member.outside !== null
            ? []
            : (await tx.select(agentInfo).from(agents).where(activeAgents(orgId)).orderBy(agents.name))
                .filter((a) => canTalkTo(a, userId, speakerOf(membership)))
                .map((a) => ({
                  id: a.id,
                  name: a.name,
                  role: a.role,
                  audience: a.audienceMode,
                  ...agentRights(a, userId, membership),
                }));
        return { userId, inbox, agents: choices };
      }),
    );
  });

  // An inbox copy has no source authorization. Only its named recipient can fetch the exact archived bytes.
  app.post(root, async (c) => {
    const orgId = requireId(c.req.param("orgId"));
    const userId = c.get("user").id;
    if (!(await deps.adapters.rateLimiter.consume("team:" + userId, { limit: 90, windowMs: 60000 })).allowed)
      throw new TooManyError("Try again in a minute");
    const parsed = download.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) throw new ValidationError("Choose an approved presentation.");
    const { id, digest } = parsed.data;
    const bytes = await deps.db.transaction(async (tx) => {
      const target = await recipientOf(tx, orgId, userId);
      const copy = async (key: string) =>
        (
          await tx
            .select({ data: records.data })
            .from(records)
            .where(and(item(orgId, key), eq(records.ownerId, userId)))
            .for("share")
        )[0]?.data;
      const receipt = (await copy("inbox:" + id)) as Inbox | undefined;
      if (
        !receipt ||
        receipt.id !== id ||
        receipt.since !== target.since ||
        receipt.fingerprint !== target.fingerprint ||
        receipt.fileDigest !== digest ||
        receipt.digest !== sha256(receipt.text)
      )
        throw new NotFoundError();
      const binary = (await copy("deck:" + id)) as { base64?: string } | undefined;
      if (!binary?.base64 || binary.base64.length > 700000) throw new NotFoundError();
      const archive = Buffer.from(binary.base64, "base64");
      if (byteDigest(archive) !== digest) throw new NotFoundError();
      await recordAudit(tx, {
        orgId,
        actor: { type: "person", id: userId },
        action: "team.download",
        target: { type: "team_delivery", id },
      });
      return archive;
    });
    return new Response(new Uint8Array(bytes), {
      headers: {
        "cache-control": "private, no-store",
        "content-type": pptxType,
        "content-disposition": 'attachment; filename="Orbit.pptx"',
        "content-security-policy": "sandbox",
        "x-content-type-options": "nosniff",
        "x-orbit-sha256": digest,
      },
    });
  });

  app.get(detail, async (c) => {
    const orgId = requireId(c.req.param("orgId"));
    const agentId = requireId(c.req.param("agentId"));
    const userId = c.get("user").id;
    c.header("Cache-Control", "no-store");
    return c.json(
      await deps.db.transaction(async (tx) => {
        const rights = await authorized(tx, orgId, userId, agentId);
        const membersList = await tx
          .select(basic)
          .from(members)
          .innerJoin(users, eq(users.id, members.userId))
          .where(and(eq(members.orgId, orgId), isNull(users.deletionDueAt)))
          .orderBy(users.name);
        const works = await tx
          .select({ data: records.data, version: records.version, owner: records.ownerId })
          .from(records)
          .where(and(scope(orgId), like(records.key, `work:${agentId}:%`)))
          .orderBy(desc(records.updatedAt))
          .limit(50);
        const now = Date.now();
        return {
          rights: { ...rights, send: pilotEnabled(deps.config, "send") },
          people: membersList.filter((m) => m.outside === null || rights.deliver),
          lessons: (await lessonsOf(tx, orgId, agentId)).map((rule) => ({
            ...rule,
            active: activeLesson(rule, now),
            expired: Date.parse(rule.expires) <= now,
          })),
          works: works.map(({ data, version, owner }) => {
            const w = data as Work;
            return {
              id: w.id,
              version,
              owner,
              revisions: w.revisions,
              transfers: w.transfers,
              stage: w.stage,
              rules: w.rules,
              suggestion: suggest(w, now),
              reminder: w.reminder,
              snoozeUntil: w.snoozeUntil,
              receipts: w.receipts.map((r) => (rights.deliver ? r : { id: r.id, at: r.at, revision: r.revision })),
            };
          }),
        };
      }),
    );
  });

  app.post(detail, async (c) => {
    const orgId = requireId(c.req.param("orgId"));
    const agentId = requireId(c.req.param("agentId"));
    const userId = c.get("user").id;
    c.header("Cache-Control", "no-store");
    if (!(await deps.adapters.rateLimiter.consume(`team:${userId}`, { limit: 90, windowMs: 60000 })).allowed)
      throw new TooManyError("Try again in a minute");
    const parsed = command.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      throw new ValidationError("Check the fields and remove any credentials, private links or hidden characters.");
    const body = parsed.data;
    const result = await deps.db.transaction(async (tx) => {
      const rights = await authorized(tx, orgId, userId, agentId, true);
      const now = Date.now();
      const at = new Date(now).toISOString();
      const audit = (id: string, version: number, decision?: string) =>
        recordAudit(tx, {
          orgId,
          actor: { type: "person", id: userId },
          action: `team.${body.op}`,
          target: { type: "team_item", id },
          details: { agentId, version, decision },
        });
      if (body.op === "propose") {
        if (body.before === body.after) throw new ValidationError("Provide a change.");
        const rule: Lesson = {
          id: crypto.randomUUID(),
          before: body.before,
          after: body.after,
          origin: body.origin,
          created: at,
          expires: new Date(now + body.days * 86400000).toISOString(),
          by: userId,
          decision: "proposed",
          history: [],
        };
        if ((await lessonsOf(tx, orgId, agentId)).length >= 100) throw new ConflictError("Team rule limit reached.");
        await tx
          .insert(records)
          .values({ orgId, area, key: `rule:${agentId}:${rule.id}`, ownerId: userId, data: rule });
        await audit(rule.id, 1);
        return { id: rule.id, version: 1 };
      }
      const key = `${body.op === "rule" ? "rule" : "work"}:${agentId}:${body.id}`;
      if (body.op === "create") {
        checkFields(body.fields);
        const count = await tx
          .select({ key: records.key })
          .from(records)
          .where(and(scope(orgId), like(records.key, `work:${agentId}:%`)))
          .limit(50);
        if (count.length >= 50) throw new ConflictError("This Orbi has reached the pilot limit of 50 work items.");
        const rules = (await lessonsOf(tx, orgId, agentId)).filter((r) => activeLesson(r, now)).map((r) => r.id);
        const work: Work = {
          id: body.id,
          revisions: [{ fields: body.fields, at, by: userId }],
          rules,
          transfers: [],
          reminder: "active",
          snoozeUntil: 0,
          stage: "open",
          receipts: [],
        };
        const [added] = await tx
          .insert(records)
          .values({ orgId, area, key, ownerId: userId, data: work })
          .onConflictDoNothing()
          .returning({ key: records.key });
        if (!added) throw stale();
        await audit(body.id, 1);
        return { id: body.id, version: 1 };
      }

      const [row] = await tx.select().from(records).where(item(orgId, key)).for("update");
      if (!row) throw new NotFoundError();
      if (row.version !== body.version) throw stale();
      const version = row.version + 1;
      async function update(data: Lesson | Work, ownerId: string, decision?: string) {
        const [saved] = await tx
          .update(records)
          .set({ data, ownerId, version, updatedAt: new Date() })
          .where(and(item(orgId, key), eq(records.version, version - 1)))
          .returning({ key: records.key });
        if (!saved) throw stale();
        await audit(data.id, version, decision);
      }
      if (body.op === "rule") {
        if (!rights.review) throw new ForbiddenError();
        const rule = row.data as Lesson;
        decide(rule, userId, body.choice, now);
        await update(rule, row.ownerId, body.choice);
        return { id: rule.id, version };
      }
      const work = row.data as Work;
      if (body.op === "claim") {
        if (row.ownerId !== body.previous || row.ownerId === userId) throw stale();
        work.transfers.push({ from: row.ownerId, to: userId, at });
      } else if (row.ownerId !== userId) throw new ForbiddenError("Claim this version before editing.");
      const pending = work.review;
      delete work.review;
      if (body.op === "restore" || body.op === "edit") revise(work, body, userId, at);
      if (body.op === "prompt") reminder(work, body.choice, now);
      if (body.op === "advance") advance(work);

      if (body.op === "review" || body.op === "deliver") {
        if (!rights.deliver) throw new ForbiddenError();
        if (body.recipient === userId && !body.format) throw new ValidationError("Select another member.");
        const target = await recipientOf(tx, orgId, body.recipient);
        if (body.op === "deliver") {
          if (!pilotEnabled(deps.config, "send")) throw new ForbiddenError("Delivery is disabled.");
          if (
            !pending ||
            pending.format !== body.format ||
            pending.expires <= Date.now() ||
            pending.tokenHash !== sha256(body.token) ||
            pending.by !== userId ||
            pending.recipient !== body.recipient ||
            target.fingerprint !== pending.recipientFingerprint ||
            body.digest !== pending.digest
          )
            throw stale();
        }
        // Build from the allowed slide text only and compare the actual file hash again at commitment.
        const deck = body.format === "pptx" ? await reviewedDeck(latest(work)) : undefined;
        const clean = deck ? { text: deck.text, digest: deck.digest, omitted: deck.omitted } : sanitize(latest(work));
        if (work.receipts.some((r) => r.to === body.recipient && r.format === body.format && r.digest === clean.digest))
          throw new ConflictError("This copy was already delivered.");
        if (body.op === "review") {
          const token = crypto.randomUUID();
          const expires = now + 300000;
          work.review = {
            format: body.format,
            by: userId,
            recipient: body.recipient,
            recipientFingerprint: target.fingerprint,
            digest: clean.digest,
            tokenHash: sha256(token),
            expires,
          };
          await update(work, userId);
          return {
            id: work.id,
            version,
            preview: { ...clean, token, recipient: body.recipient, expires, format: body.format },
          };
        }
        if (!pending || pending.expires <= Date.now() || pending.digest !== clean.digest) throw stale();
        const id = crypto.randomUUID();
        // Keep approved binary bytes separate from normal inbox reads. No links to the internal source.
        if (deck)
          await tx.insert(records).values({
            orgId,
            area,
            key: "deck:" + id,
            ownerId: body.recipient,
            data: { base64: Buffer.from(deck.bytes).toString("base64") },
          });
        await tx.insert(records).values({
          orgId,
          area,
          key: `inbox:${id}`,
          ownerId: body.recipient,
          data: {
            id,
            since: target.since,
            at,
            text: clean.text,
            digest: sha256(clean.text),
            ...(deck ? { fileDigest: deck.digest, fingerprint: target.fingerprint } : {}),
          },
        });
        work.receipts.push({
          format: body.format,
          id,
          at,
          by: userId,
          to: body.recipient,
          digest: clean.digest,
          revision: work.revisions.length,
        });
      }
      await update(work, userId, body.op === "prompt" ? body.choice : undefined);
      return { id: work.id, version };
    });
    return c.json(result);
  });
  return app;
}
