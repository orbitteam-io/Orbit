import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "@hono/zod-openapi";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const binding = z
  .object({
    actor: id,
    userId: z.string().min(1).max(256),
    memberSince: z.iso.datetime(),
  })
  .strict();
const shared = {
  id,
  orgId: z.uuid(),
  expiresAt: z.iso.datetime(),
  secret: z
    .string()
    .min(32)
    .max(256)
    .regex(/^[\x21-\x7e]+$/),
  bindings: z.array(binding).min(1).max(200),
};
const installation = z.discriminatedUnion("provider", [
  z
    .object({
      ...shared,
      provider: z.literal("linear"),
      organizationId: z.uuid(),
      webhookId: z.uuid(),
      bindings: z
        .array(binding.extend({ actor: z.uuid() }))
        .min(1)
        .max(200),
    })
    .strict(),
  z.object({ ...shared, provider: z.literal("pagerduty"), serviceId: id }).strict(),
]);
export type MonitorInstallation = z.infer<typeof installation>;

function source(i: MonitorInstallation) {
  return i.provider === "linear" ? [i.provider, i.organizationId, i.webhookId] : [i.provider, i.serviceId];
}

// Never let two tenants claim the same provider scope or accept each other's signatures.
export function monitorInstallations(raw?: string, now = Date.now()): MonitorInstallation[] {
  if (!raw) return [];
  try {
    const items = z.array(installation).max(100).parse(JSON.parse(raw));
    const unique = (values: string[]) => new Set(values).size === values.length;
    if (
      !unique(items.map((i) => i.id)) ||
      !unique(items.map((i) => i.secret)) ||
      !unique(items.map((i) => JSON.stringify(source(i)))) ||
      items.some((i) => !unique(i.bindings.map((b) => b.actor)))
    )
      return [];
    return items.filter((i) => Date.parse(i.expiresAt) > now);
  } catch {
    return [];
  }
}

// Keyed identifiers prevent guessing short incident IDs. Neither the provider actor nor the Orbit user
// is needed in a stored receipt. Removing a binding from config removes its receipts from the feed.
function digest(key: string, i: MonitorInstallation, purpose: string, parts: string[]) {
  return createHmac("sha256", key)
    .update(JSON.stringify(["monitor/v1", purpose, i.orgId, ...source(i), ...parts]))
    .digest("hex");
}
export function bindingKey(key: string, i: MonitorInstallation, b: z.infer<typeof binding>) {
  return digest(key, i, "binding", [i.id, b.actor, b.userId, b.memberSince]);
}

const incidentKinds = z.enum([
  "incident.triggered",
  "incident.acknowledged",
  "incident.escalated",
  "incident.priority_updated",
  "incident.reopened",
  "incident.resolved",
]);
const instant = z.iso.datetime({ offset: true }).refine((v) => Number.isFinite(Date.parse(v)));
const linear = z.object({
  action: z.enum(["create", "update", "remove"]),
  type: z.enum(["Issue", "Comment"]),
  actor: z.object({ id, type: id }).nullable(),
  data: z.object({ id: z.uuid() }),
  createdAt: instant,
  organizationId: z.uuid(),
  webhookId: z.uuid(),
  webhookTimestamp: z.number().int().positive(),
});
const pagerduty = z.object({
  event: z.object({
    id,
    event_type: incidentKinds,
    resource_type: z.literal("incident"),
    agent: z.object({ id, type: id }).nullable(),
    occurred_at: instant,
    data: z.object({
      id,
      type: z.literal("incident"),
      service: z.object({ id, type: z.literal("service_reference") }),
    }),
  }),
});
export const receipt = z
  .object({
    provider: z.enum(["linear", "pagerduty"]),
    kind: z.union([incidentKinds, z.string().regex(/^(issue|comment)\.(create|update|remove)$/)]),
    occurredAt: z.iso.datetime(),
    reference: z.string().regex(/^[a-f0-9]{20}$/),
  })
  .strict();

// https://linear.app/developers/webhooks
// https://docs.pagerduty.com/developer/verifying-webhook-signatures
function authentic(i: MonitorInstallation, raw: Uint8Array, headers: Headers) {
  const expected = createHmac("sha256", i.secret).update(raw).digest();
  const matches = (hex: string) => /^[0-9a-f]{64}$/i.test(hex) && timingSafeEqual(Buffer.from(hex, "hex"), expected);
  if (i.provider === "linear") return matches(headers.get("linear-signature") ?? "");
  return (headers.get("x-pagerduty-signature") ?? "").split(",").some((part) => {
    const s = part.trim();
    return s.startsWith("v1=") && matches(s.slice(3));
  });
}

/** null rejects the request. undefined acknowledges a genuine but unbound notification without storing it. */
export function monitorEvent(key: string, i: MonitorInstallation, raw: Uint8Array, headers: Headers, now = Date.now()) {
  if (Date.parse(i.expiresAt) <= now || !authentic(i, raw, headers)) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    return null;
  }
  function normalize(actor: string, kind: string, at: string, resource: string, identity: string[]) {
    const binding = i.bindings.find((b) => b.actor === actor);
    if (!binding) return undefined;
    return {
      binding,
      key: digest(key, i, "event", identity),
      data: {
        provider: i.provider,
        kind,
        occurredAt: new Date(at).toISOString(),
        reference: digest(key, i, "resource", [resource]).slice(0, 20),
      },
    };
  }
  if (i.provider === "linear") {
    const parsed = linear.safeParse(payload);
    if (!parsed.success) return null;
    const e = parsed.data;
    if (
      e.webhookId !== i.webhookId ||
      e.organizationId !== i.organizationId ||
      Math.abs(now - e.webhookTimestamp) > 60_000 ||
      headers.get("linear-event") !== e.type ||
      !z.uuidv4().safeParse(headers.get("linear-delivery")).success
    )
      return null;
    if (e.actor?.type !== "user") return undefined;
    const kind = e.type.toLowerCase() + "." + e.action;
    // Neither an unsigned delivery header nor a new send timestamp can defeat idempotency.
    return normalize(e.actor.id, kind, e.createdAt, e.data.id, [kind, e.data.id, e.createdAt, e.actor.id]);
  }
  const parsed = pagerduty.safeParse(payload);
  if (!parsed.success) return null;
  const e = parsed.data.event;
  if (e.data.service.id !== i.serviceId || Math.abs(now - Date.parse(e.occurred_at)) > 300_000) return null;
  if (e.agent?.type !== "user_reference") return undefined;
  return normalize(e.agent.id, e.event_type, e.occurred_at, e.data.id, [e.id]);
}
