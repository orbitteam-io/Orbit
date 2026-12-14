import { and, type Database, eq, gte, inArray, isNull, like, schema, sql } from "@cyryx-orbit/db";
import {
  ACCESS_COLUMNS,
  ConflictError,
  canTalkTo,
  ForbiddenError,
  holdsSecret,
  looksLikeSecret,
  NotFoundError,
  openSecret,
  randomToken,
  recordAudit,
  requireChangePermission,
  type SealedSecret,
  safeEqual,
  sealSecret,
  sha256,
  speakerOf,
  TooManyError,
  ValidationError,
} from "@cyryx-orbit/engine";
import { z } from "@hono/zod-openapi";
import type { AppDeps } from "./context";
import type { Installation, Receipt } from "./master-meeting-channel";

const { orbitRecords: r, agents: a } = schema;
const area = "meetings";
const day = 86_400_000;
const keyOf = (orgId: string, key: string) => and(eq(r.orgId, orgId), eq(r.area, area), eq(r.key, key));
const nowIso = (at: number) => new Date(at).toISOString();
type Link = {
  installation: string;
  orgId: string;
  agentId: string;
  userId: string;
  actorHash: string;
  provider: Installation["provider"];
  conversations: string[];
  expiresAt: string;
  scope: string;
};
type Consent = { kind: "channel-consent"; enabledAt: string; expiresAt: string | null };
type Message = { text: string; draft?: string; proof?: string; reviewUntil?: string; approvedAt?: string };
export type PrivateContent = {
  scope: string;
  consentVersion: number;
  expiresAt: string;
  sealed: SealedSecret;
  status: "new" | "prepared" | "approved";
};
const scopeId = z.string().regex(/^consent\.[a-f0-9]{64}$/);
const receiptId = z.string().regex(/^receipt\.[a-f0-9]{64}$/);
const consent = { scope: scopeId, version: z.number().int().nonnegative() };
const subject = { ...consent, id: receiptId };
export const reviewCommand = z.discriminatedUnion("op", [
  z.object({ ...consent, op: z.literal("enable"), authorized: z.literal(true) }).strict(),
  z.object({ ...consent, op: z.literal("withdraw"), authorized: z.literal(true) }).strict(),
  z.object({ ...subject, op: z.literal("open") }).strict(),
  z.object({ ...subject, op: z.literal("erase"), authorized: z.literal(true) }).strict(),
  z.object({ ...subject, op: z.literal("prepare"), draft: z.string().trim().min(1).max(2300) }).strict(),
  z
    .object({
      ...subject,
      op: z.literal("approve"),
      proof: z.string().regex(/^[a-zA-Z0-9_-]{32}$/),
      digest: z.string().regex(/^[a-f0-9]{64}$/),
      authorized: z.literal(true),
    })
    .strict(),
]);
export const reviewLinkView = z.object({
  ...consent,
  agentId: z.uuid(),
  provider: z.enum(["slack", "teams"]),
  expiresAt: z.iso.datetime().nullable(),
  groups: z.number().int(),
});
export const reviewSummary = z.object({
  scope: scopeId,
  version: z.number().int().positive(),
  status: z.enum(["new", "prepared", "approved"]),
  expiresAt: z.iso.datetime(),
});
export const reviewResult = z.object({
  version: z.number().int().positive(),
  state: z.enum(["enabled", "withdrawn", "new", "prepared", "approved", "erased"]),
  sent: z.literal(false),
  text: z.string().optional(),
  draft: z.string().optional(),
  proof: z.string().optional(),
  digest: z.string().optional(),
  reviewUntil: z.iso.datetime().optional(),
  approvedAt: z.iso.datetime().optional(),
  threadRef: z.string().optional(),
  expiresAt: z.iso.datetime().optional(),
});
type Command = z.infer<typeof reviewCommand>;
type Result = z.infer<typeof reviewResult>;

function sensitive(text: string) {
  return (
    looksLikeSecret(text) ||
    holdsSecret(new TextEncoder().encode(text)) ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text.replace(/[\r\n\t]/g, "")) ||
    /(?:^|[\s?&])(?:password|senha|passwd|passcode|pwd|secret|api[_ -]?key|token|access_token|key|p)\s*[:=]|\bbearer\s+\S+/i.test(
      text,
    )
  );
}

// Bind consent to this exact membership period, actor, installation and approved channels.
// Linking an external account, changing an allowlist or rejoining a workspace never carries forward consent.
export function actorLinks(i: Installation, installation: string, userId: string, since: Date): Link[] {
  return i.bindings
    .filter((b) => b.privateReview && b.userId === userId)
    .map((b) => {
      const actorHash = sha256(b.actor);
      const scope =
        "consent." +
        sha256(
          JSON.stringify([
            installation,
            i.orgId,
            i.botId,
            i.expiresAt,
            userId,
            since.toISOString(),
            actorHash,
            [...i.conversations].sort(),
          ]),
        );
      return {
        scope,
        installation,
        orgId: i.orgId,
        agentId: i.agentId,
        userId,
        actorHash,
        provider: i.provider,
        conversations: i.conversations,
        expiresAt: i.expiresAt,
      };
    });
}
const typedConsent = (v: unknown) => v as Consent | undefined;
function live(link: Link, data: Consent | undefined): data is Consent & { expiresAt: string } {
  return (
    data?.kind === "channel-consent" &&
    !!data.expiresAt &&
    Date.parse(data.expiresAt) > Date.now() &&
    Date.parse(link.expiresAt) > Date.now()
  );
}
export async function reviewSettings(tx: Database, orgId: string, userId: string, links: Link[]) {
  if (!links.length) return [];
  const rows = await tx
    .select()
    .from(r)
    .where(
      and(
        eq(r.orgId, orgId),
        eq(r.area, area),
        eq(r.ownerId, userId),
        inArray(
          r.key,
          links.map((l) => l.scope),
        ),
      ),
    );
  return links.map((link) => {
    const row = rows.find((v) => v.key === link.scope);
    const data = typedConsent(row?.data);
    return {
      scope: link.scope,
      provider: link.provider,
      agentId: link.agentId,
      version: row?.version ?? 0,
      expiresAt: live(link, data) ? data.expiresAt : null,
      groups: link.conversations.length,
    };
  });
}
export const threadRef = (entry: Receipt) =>
  sha256(JSON.stringify([entry.installation, entry.conversation, entry.thread])).slice(0, 12);
const associated = (orgId: string, userId: string, id: string, entry: Receipt, scope: string, version: number) =>
  JSON.stringify([
    "channel-private/v1",
    orgId,
    userId,
    id,
    entry.installation,
    entry.actorHash,
    entry.agentId,
    entry.provider,
    entry.conversation,
    entry.thread,
    entry.direct,
    entry.at,
    scope,
    version,
  ]);
export async function removePrivate(tx: Database, orgId: string, installation: string, scope?: string) {
  // Erasure preserves the idempotency key, even if the provider retries the old event.
  await tx
    .update(r)
    .set({ data: sql`${r.data} - 'review'`, version: sql`${r.version} + 1`, updatedAt: new Date() })
    .where(
      and(
        eq(r.orgId, orgId),
        eq(r.area, area),
        like(r.key, "receipt.%"),
        sql`${r.data}->>'installation' = ${installation} and ${r.data}->'review' is not null`,
        scope ? sql`${r.data}->'review'->>'scope' = ${scope}` : undefined,
      ),
    );
}
export async function captureText(
  tx: Database,
  deps: AppDeps,
  i: Installation,
  userId: string,
  since: Date,
  id: string,
  receipt: Receipt,
  text: string,
): Promise<PrivateContent | undefined> {
  if (text.length > 4000 || !text.trim() || sensitive(text)) return;
  const link = actorLinks(i, receipt.installation, userId, since).find((l) => l.actorHash === receipt.actorHash);
  if (!link) return;
  const [grant] = await tx
    .select()
    .from(r)
    .where(and(keyOf(i.orgId, link.scope), eq(r.ownerId, userId)))
    .for("share");
  const policy = typedConsent(grant?.data);
  if (!grant || !live(link, policy)) return;
  const stamp = Date.parse(receipt.at);
  if (stamp < Date.parse(policy.enabledAt) || stamp >= Date.parse(policy.expiresAt) || stamp > Date.now() + 60_000)
    return;
  const aad = associated(i.orgId, userId, id, receipt, link.scope, grant.version);
  return {
    scope: link.scope,
    consentVersion: grant.version,
    expiresAt: policy.expiresAt,
    status: "new",
    sealed: await sealSecret(deps.adapters.keyWrapper, JSON.stringify({ text }), aad),
  };
}
function matches(link: Link, receipt: Receipt) {
  return (
    receipt.kind === "receipt" &&
    receipt.installation === link.installation &&
    receipt.actorHash === link.actorHash &&
    receipt.agentId === link.agentId &&
    receipt.provider === link.provider &&
    (receipt.direct || link.conversations.includes(receipt.conversation))
  );
}
function stale(): never {
  throw new ConflictError("Refresh to review the current version", "channel.stale");
}

// User input never selects a chat destination. Only the authenticated event determines the thread.
// No send capability, network request or model call exists along this path.
export async function reviewPrivate(
  deps: AppDeps,
  userId: string,
  orgId: string,
  input: Command,
  linkFor: (since: Date) => Link | undefined,
): Promise<Result> {
  if (
    !(
      await deps.adapters.rateLimiter.consume("channel-review:" + orgId + ":" + userId, { limit: 60, windowMs: 60_000 })
    ).allowed
  )
    throw new TooManyError("Try again shortly");
  return deps.db.transaction(async (tx): Promise<Result> => {
    const m = schema.organizationMembers;
    const [member] = await tx
      .select({ since: m.createdAt, outside: m.outsideOf })
      .from(m)
      .where(and(eq(m.orgId, orgId), eq(m.userId, userId)))
      .for("share");
    if (!member || member.outside !== null) throw new ForbiddenError();
    const membership = await requireChangePermission(tx, userId, orgId, "read");
    const link = linkFor(member.since);
    if (!link || link.userId !== userId || link.orgId !== orgId || link.scope !== input.scope)
      throw new NotFoundError();
    const { scope, installation, agentId } = link;
    if (input.op === "enable")
      await tx
        .insert(r)
        .values({ orgId, area, key: installation, ownerId: userId, data: { kind: "installation", active: true } })
        .onConflictDoNothing();
    const [install] = await tx.select().from(r).where(keyOf(orgId, installation)).for("update");
    if (!(install?.data as { active?: boolean })?.active || Date.parse(link.expiresAt) <= Date.now())
      throw new NotFoundError();
    const [agent] = await tx
      .select({ ...ACCESS_COLUMNS })
      .from(a)
      .where(and(eq(a.orgId, orgId), eq(a.id, agentId), isNull(a.deletedAt), isNull(a.archivedAt), isNull(a.builtin)))
      .for("share");
    if (!agent || !canTalkTo(agent, userId, speakerOf(membership))) throw new NotFoundError();
    const clause = and(keyOf(orgId, scope), eq(r.ownerId, userId));
    const [consentRow] = await tx.select().from(r).where(clause).for("update");
    const policy = typedConsent(consentRow?.data);
    const now = Date.now();
    const audit = async (action: string, target: string) =>
      recordAudit(tx, {
        orgId,
        actor: { type: "person", id: userId },
        action: "channel." + action,
        target: { type: "channel_review", id: target },
        details: { provider: link.provider, agentId, sent: false },
      });
    if (input.op === "enable" || input.op === "withdraw") {
      if ((consentRow?.version ?? 0) !== input.version) stale();
      const enable = input.op === "enable";
      if (enable && live(link, policy)) stale();
      if (!enable && !consentRow) throw new NotFoundError();
      const next: Consent = {
        kind: "channel-consent",
        enabledAt: nowIso(now),
        expiresAt: enable ? nowIso(Math.min(now + day, Date.parse(link.expiresAt))) : null,
      };
      if (consentRow) {
        await removePrivate(tx, orgId, installation, scope);
        await tx
          .update(r)
          .set({ data: next, version: input.version + 1, updatedAt: new Date(now) })
          .where(clause);
      } else await tx.insert(r).values({ orgId, area, key: scope, ownerId: userId, data: next });
      await audit(input.op, scope);
      return { version: input.version + 1, state: enable ? "enabled" : "withdrawn", sent: false };
    }
    if (!consentRow || !live(link, policy)) throw new NotFoundError();
    const rowFilter = and(keyOf(orgId, input.id), eq(r.ownerId, userId), gte(r.createdAt, member.since));
    const [row] = await tx.select().from(r).where(rowFilter).for("update");
    const receipt = row?.data as Receipt | undefined;
    const review = receipt?.review;
    if (
      !row ||
      !receipt ||
      !review ||
      review.scope !== scope ||
      !matches(link, receipt) ||
      review.expiresAt !== policy.expiresAt ||
      review.consentVersion !== consentRow.version
    )
      throw new NotFoundError();
    if (input.op === "erase") {
      if (row.version !== input.version) stale();
      const { review: _irretrievable, ...metadata } = receipt;
      await tx
        .update(r)
        .set({ data: metadata, version: row.version + 1, updatedAt: new Date(now) })
        .where(rowFilter);
      await audit(input.op, input.id);
      return { state: "erased", version: row.version + 1, sent: false };
    }
    const aad = associated(orgId, userId, input.id, receipt, scope, consentRow.version);
    let record: Message;
    try {
      record = JSON.parse(
        await openSecret([deps.adapters.keyWrapper, ...deps.adapters.legacyKeyWrappers], review.sealed, aad),
      ) as Message;
    } catch {
      throw new ConflictError("Content unavailable", "channel.locked");
    }
    if (!live(link, policy)) throw new NotFoundError();
    const digest = (draft: string) => sha256(JSON.stringify([aad, record.text, draft]));
    const view: Result = {
      version: row.version,
      state: review.status,
      sent: false,
      threadRef: threadRef(receipt),
      expiresAt: policy.expiresAt,
    };
    if (
      input.op === "approve" &&
      record.approvedAt &&
      input.version + 1 === row.version &&
      record.draft &&
      record.proof &&
      safeEqual(input.proof, record.proof) &&
      digest(record.draft) === input.digest
    )
      return { ...view, approvedAt: record.approvedAt };
    if (input.version !== row.version) stale();
    if (input.op === "open") return { ...view, text: record.text, draft: record.draft, approvedAt: record.approvedAt };
    if (record.approvedAt) stale();
    if (input.op === "prepare") {
      if (sensitive(input.draft))
        throw new ValidationError("Remove credentials or invisible characters", "channel.sensitive");
      record = {
        text: record.text,
        draft: input.draft,
        proof: randomToken(),
        reviewUntil: nowIso(Math.min(Date.now() + 300_000, Date.parse(policy.expiresAt))),
      };
      review.status = "prepared";
    } else {
      if (
        !record.proof ||
        !safeEqual(input.proof, record.proof) ||
        !record.draft ||
        !record.reviewUntil ||
        Date.parse(record.reviewUntil) <= Date.now() ||
        digest(record.draft) !== input.digest
      )
        stale();
      record.approvedAt = nowIso(Date.now());
      review.status = "approved";
    }
    review.sealed = await sealSecret(deps.adapters.keyWrapper, JSON.stringify(record), aad);
    if (!live(link, policy)) throw new NotFoundError();
    await tx
      .update(r)
      .set({ data: receipt, version: row.version + 1, updatedAt: new Date(now) })
      .where(rowFilter);
    await audit(input.op, input.id);
    return {
      ...view,
      state: review.status,
      version: row.version + 1,
      ...(input.op === "prepare"
        ? { draft: record.draft, digest: digest(input.draft), proof: record.proof, reviewUntil: record.reviewUntil }
        : { approvedAt: record.approvedAt }),
    };
  });
}
