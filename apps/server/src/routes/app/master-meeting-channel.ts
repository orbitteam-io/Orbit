import { createHmac, timingSafeEqual } from "node:crypto";
import { and, type Database, eq, inArray, isNull, schema } from "@cyryx-orbit/db";
import {
  ACCESS_COLUMNS,
  canTalkTo,
  ForbiddenError,
  requireChangePermission,
  sha256,
  speakerOf,
} from "@cyryx-orbit/engine";
import { OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import type { AppDeps } from "./context";
import { pilotWorkspace } from "./master-flags";
import { captureText, type PrivateContent, removePrivate } from "./master-meeting-review";

export async function memberSince(tx: Database, orgId: string, userId: string) {
  const m = schema.organizationMembers;
  const [member] = await tx
    .select({ createdAt: m.createdAt, outside: m.outsideOf })
    .from(m)
    .where(and(eq(m.orgId, orgId), eq(m.userId, userId)))
    .for("share");
  if (!member || member.outside !== null) throw new ForbiddenError();
  return member.createdAt;
}
const id = z
  .string()
  .min(1)
  .max(400)
  .regex(/^[\x21-\x7E]+$/);
const installation = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
    provider: z.enum(["slack", "teams"]),
    tenant: id,
    appId: id,
    botId: id,
    orgId: z.uuid(),
    agentId: z.uuid(),
    expiresAt: z.iso.datetime(),
    secret: z.string().min(32).max(200),
    conversations: z.array(id).max(100),
    bindings: z
      .array(z.object({ actor: id, userId: id, privateReview: z.boolean().optional() }).strict())
      .min(1)
      .max(500),
  })
  .strict();
export type Installation = z.infer<typeof installation>;

// Installed by an operator, never by an untrusted callback. Ambiguous routing is a failed installation.
export function channelInstallations(value?: string): Installation[] {
  if (!value) return [];
  try {
    const items = z.array(installation).max(150).parse(JSON.parse(value));
    const unique = (values: string[]) => values.length === new Set(values).size;
    if (
      !unique(items.map((i) => i.id)) ||
      !unique(items.map((i) => JSON.stringify([i.provider, i.appId, i.tenant]))) ||
      items.some((i) => !unique(i.bindings.map((b) => b.actor)))
    )
      return [];
    return items.filter((i) => Date.parse(i.expiresAt) > Date.now());
  } catch {
    return [];
  }
}

const slack = z.object({
  type: z.literal("event_callback"),
  api_app_id: id,
  team_id: id,
  event_id: id,
  is_ext_shared_channel: z.boolean().optional(),
  event: z.object({
    type: id,
    user: id.optional(),
    channel: id.optional(),
    channel_type: id.optional(),
    ts: z
      .string()
      .regex(/^\d{10}\.\d{1,6}$/)
      .optional(),
    thread_ts: z
      .string()
      .regex(/^\d{10}\.\d{1,6}$/)
      .optional(),
    text: z.unknown().optional(),
    bot_id: z.unknown().optional(),
    subtype: id.optional(),
    files: z.array(z.unknown()).optional(),
  }),
});
const teams = z.object({
  type: z.enum(["message", "installationUpdate"]),
  id,
  channelId: z.literal("msteams"),
  action: id.optional(),
  text: z.unknown().optional(),
  textFormat: z.string().optional(),
  timestamp: z.iso.datetime({ offset: true }),
  replyToId: id.optional(),
  recipient: z.object({ id }),
  from: z.object({ id, role: id.optional() }),
  conversation: z.object({
    id,
    tenantId: id.optional(),
    conversationType: z.enum(["personal", "groupChat", "channel"]),
  }),
  channelData: z.object({ tenant: z.object({ id }) }),
  entities: z.array(z.object({ type: id, mentioned: z.object({ id }).optional() })).optional(),
  attachments: z.array(z.unknown()).optional(),
});
type Incoming =
  | { kind: "challenge"; challenge: string }
  | { kind: "revoked" }
  | {
      kind: "message";
      event: string;
      actor: string;
      conversation: string;
      thread: string;
      at: string;
      direct: boolean;
      attachments: boolean;
      text?: string;
    };

// Slack signs the original body (https://docs.slack.dev/authentication/verifying-requests-from-slack/).
// Teams requires an operator bridge which first validates the Microsoft activity via the SDK.
// An arbitrary Microsoft bearer or a browser cookie is never a trusted bridge.
export function verifyChannel(i: Installation, raw: string, headers: Headers, now = Date.now()): Incoming | null {
  const isSlack = i.provider === "slack";
  const prefix = isSlack ? "x-slack-" : "x-orbit-";
  const stamp = headers.get(`${prefix}request-timestamp`) ?? "";
  const signature = headers.get(`${prefix}signature`) ?? "";
  if (
    !/^\d{10}$/.test(stamp) ||
    Math.abs(now - Number(stamp) * 1000) > 300_000 ||
    !/^v[01]=[0-9a-f]{64}$/.test(signature) ||
    Date.parse(i.expiresAt) <= now
  )
    return null;
  const context = isSlack ? "v0:" : `v1:${i.id}:${i.appId}:`;
  const expected =
    (isSlack ? "v0=" : "v1=") +
    createHmac("sha256", i.secret)
      .update(`${context + stamp}:${raw}`)
      .digest("hex");
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (isSlack) {
    const handshake = z.object({ type: z.literal("url_verification"), challenge: id }).safeParse(value);
    if (handshake.success) return { kind: "challenge", challenge: handshake.data.challenge };
    const parsed = slack.safeParse(value);
    if (!parsed.success) return null;
    const { api_app_id, team_id, event_id, event: e, is_ext_shared_channel } = parsed.data;
    if (api_app_id !== i.appId || team_id !== i.tenant || is_ext_shared_channel) return null;
    if (e.type === "app_uninstalled" || e.type === "tokens_revoked") return { kind: "revoked" };
    const direct = e.type === "message" && e.channel_type === "im";
    if (
      !e.user ||
      e.user === i.botId ||
      e.bot_id ||
      e.subtype ||
      !e.channel ||
      !e.ts ||
      (!direct && (e.type !== "app_mention" || !i.conversations.includes(e.channel)))
    )
      return null;
    return {
      kind: "message",
      event: event_id,
      actor: e.user,
      conversation: e.channel,
      thread: e.thread_ts ?? e.ts,
      at: new Date(Math.floor(Number(e.ts) * 1000)).toISOString(),
      direct,
      attachments: !!e.files?.length,
      ...(typeof e.text === "string" && i.bindings.some((b) => b.actor === e.user && b.privateReview)
        ? { text: e.text }
        : {}),
    };
  }
  const parsed = teams.safeParse(value);
  if (!parsed.success) return null;
  const e = parsed.data;
  if (
    e.recipient.id !== i.botId ||
    e.channelData.tenant.id !== i.tenant ||
    (e.conversation.tenantId && e.conversation.tenantId !== i.tenant)
  )
    return null;
  if (e.type === "installationUpdate") return e.action === "remove" ? { kind: "revoked" } : null;
  const direct = e.conversation.conversationType === "personal";
  const mentioned = e.entities?.some((x) => x.type === "mention" && x.mentioned?.id === i.botId);
  if (
    e.from.id === i.botId ||
    e.from.role === "bot" ||
    (!direct && (!mentioned || !i.conversations.includes(e.conversation.id)))
  )
    return null;
  return {
    kind: "message",
    event: e.id,
    actor: e.from.id,
    conversation: e.conversation.id,
    thread: e.replyToId ?? e.id,
    at: new Date(e.timestamp).toISOString(),
    direct,
    attachments: !!e.attachments?.length,
    ...(typeof e.text === "string" &&
    (!e.textFormat || e.textFormat === "plain") &&
    i.bindings.some((b) => b.actor === e.from.id && b.privateReview)
      ? { text: e.text }
      : {}),
  };
}

const records = schema.orbitRecords;
export const installationKey = (i: Installation) =>
  `install.${sha256(JSON.stringify([i.id, i.provider, i.appId, i.tenant, i.agentId]))}`;
export const channelArea = "meetings";
export type Receipt = {
  kind: "receipt";
  installation: string;
  agentId: string;
  provider: "slack" | "teams";
  actorHash: string;
  conversation: string;
  thread: string;
  at: string;
  direct: boolean;
  attachments: boolean;
  review?: PrivateContent;
};

// Metadata by default. Text requires both the installation policy and the linked person's current consent.
// No Graph, attachment or tool access follows from a channel event.
export function meetingChannelRoutes(deps: AppDeps) {
  const app = new OpenAPIHono();
  app.use("/*", bodyLimit({ maxSize: 128 * 1024 }));
  app.post("/:installation", async (c) => {
    c.header("Cache-Control", "no-store");
    if (deps.config.ORBIT_LOCAL_PROFILE === "private") return c.body(null, 404);
    const i = channelInstallations(deps.config.ORBIT_CHANNEL_INSTALLATIONS).find(
      (x) => x.id === c.req.param("installation"),
    );
    if (!i || !pilotWorkspace(deps.config, i.orgId)) return c.body(null, 404);
    const event = verifyChannel(i, await c.req.text(), c.req.raw.headers);
    if (!event) return c.body(null, 403);
    if (event.kind === "challenge") return c.text(event.challenge);
    const installation = installationKey(i);
    if (
      !(await deps.adapters.rateLimiter.consume(`channel:${installation}`, { limit: 200, windowMs: 60_000 })).allowed &&
      event.kind !== "revoked"
    )
      return c.body(null, 429);
    const { orgId, agentId } = i;
    const binding = event.kind === "message" ? i.bindings.find((b) => b.actor === event.actor) : i.bindings[0];
    if (!binding) return c.body(null, 204);
    const { userId } = binding;
    const area = channelArea;
    const scope = and(eq(records.orgId, orgId), eq(records.area, area), eq(records.key, installation));
    await deps.db.transaction(async (tx) => {
      // One row serializes admission and revocation. A fresh installation must have a new ID.
      await tx
        .insert(records)
        .values({ orgId, area, key: installation, ownerId: userId, data: { kind: "installation", active: true } })
        .onConflictDoNothing();
      const [row] = await tx.select().from(records).where(scope).for("update");
      if (!row || !(row.data as { active?: boolean })?.active) return;
      if (event.kind === "revoked") {
        await removePrivate(tx, orgId, installation);
        await tx
          .update(records)
          .set({ data: { kind: "installation", active: false }, updatedAt: new Date(), version: row.version + 1 })
          .where(scope);
        return;
      }
      const since = await memberSince(tx, orgId, userId);
      const membership = await requireChangePermission(tx, userId, orgId, "read");
      const a = schema.agents;
      const [agent] = await tx
        .select(ACCESS_COLUMNS)
        .from(a)
        .where(and(eq(a.orgId, orgId), eq(a.id, agentId), isNull(a.deletedAt), isNull(a.archivedAt), isNull(a.builtin)))
        .for("share");
      if (!agent || !canTalkTo(agent, userId, speakerOf(membership))) return;
      const receipt: Receipt = {
        kind: "receipt",
        installation,
        agentId,
        provider: i.provider,
        actorHash: sha256(event.actor),
        conversation: event.conversation,
        thread: event.thread,
        at: event.at,
        direct: event.direct,
        attachments: event.attachments,
      };
      // A Teams activity ID is scoped to its conversation. Check old metadata keys before
      // accepting a retry. The installation lock serializes this check and the insert.
      const legacy = "receipt." + sha256(JSON.stringify([installation, event.event]));
      const key =
        i.provider === "teams"
          ? "receipt." + sha256(JSON.stringify([installation, event.conversation, event.event]))
          : legacy;
      const prior = await tx
        .select({ key: records.key, data: records.data })
        .from(records)
        .where(
          and(
            eq(records.orgId, orgId),
            eq(records.area, area),
            inArray(records.key, key === legacy ? [key] : [legacy, key]),
          ),
        );
      if (prior.some((r) => r.key === key || (r.data as Receipt).conversation === event.conversation)) return;
      if (binding.privateReview && event.text) {
        receipt.review = await captureText(tx, deps, i, userId, since, key, receipt, event.text);
      }
      await tx.insert(records).values({ orgId, area, key, ownerId: userId, data: receipt }).onConflictDoNothing();
    });
    return c.body(null, 204);
  });
  return app;
}
