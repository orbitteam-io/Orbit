/** Two local, signed callbacks for the disposable preview. No provider credentials or network requests. */
import { createHmac } from "node:crypto";
import { and, eq, schema } from "@cyryx-orbit/db";
import type { Browser, TestServer } from "../apps/server/test/harness";

export async function seedMonitorPilot(server: TestServer, owner: Browser, orgId: string) {
  if (
    process.env.TEST_DATABASE_URL ||
    process.env.NODE_ENV === "production" ||
    server.config.ORBIT_MONITOR_INSTALLATIONS
  )
    throw new Error("Refusing to replace an existing monitor installation");
  const { user } = (await (await owner("/api/app/me")).json()) as { user: { id: string } };
  const members = schema.organizationMembers;
  const [member] = await server.db
    .select({ since: members.createdAt })
    .from(members)
    .where(and(eq(members.orgId, orgId), eq(members.userId, user.id)));
  if (!member) throw new Error("Missing local monitor member");
  const binding = { userId: user.id, memberSince: member.since.toISOString() };
  const base = { orgId, expiresAt: new Date(Date.now() + 7_200_000).toISOString() };
  const actor = crypto.randomUUID();
  const linear = {
    ...base,
    provider: "linear",
    id: "fixture-linear",
    secret: crypto.randomUUID() + crypto.randomUUID(),
    organizationId: crypto.randomUUID(),
    webhookId: crypto.randomUUID(),
    bindings: [{ ...binding, actor }],
  };
  const pagerDuty = {
    ...base,
    provider: "pagerduty",
    id: "fixture-pagerduty",
    secret: crypto.randomUUID() + crypto.randomUUID(),
    serviceId: "SAMPLE1",
    bindings: [{ ...binding, actor: "SAMPLE2" }],
  };
  server.config.ORBIT_MONITOR_INSTALLATIONS = JSON.stringify([linear, pagerDuty]);
  const now = Date.now();
  const at = new Date(now).toISOString();
  for (const i of [linear, pagerDuty]) {
    const body = JSON.stringify(
      i === linear
        ? {
            type: "Issue",
            action: "update",
            createdAt: at,
            webhookTimestamp: now,
            organizationId: linear.organizationId,
            webhookId: linear.webhookId,
            actor: { id: actor, type: "user" },
            data: { id: crypto.randomUUID() },
          }
        : {
            event: {
              id: crypto.randomUUID(),
              event_type: "incident.acknowledged",
              resource_type: "incident",
              occurred_at: at,
              agent: { id: "SAMPLE2", type: "user_reference" },
              data: {
                id: "SAMPLE3",
                type: "incident",
                service: { id: pagerDuty.serviceId, type: "service_reference" },
              },
            },
          },
    );
    const signature = createHmac("sha256", i.secret).update(body).digest("hex");
    const headers = new Headers({ "content-type": "application/json" });
    if (i === linear) {
      headers.set("linear-delivery", crypto.randomUUID());
      headers.set("linear-event", "Issue");
      headers.set("linear-timestamp", String(now));
      headers.set("linear-signature", signature);
    } else headers.set("x-pagerduty-signature", "v1=" + signature);
    const response = await server.app.request("/api/orbit-monitor/" + i.id, { method: "POST", headers, body });
    if (response.status !== 204) throw new Error("Local monitor callback failed");
  }
  const feed = await owner("/api/app/organizations/" + orgId + "/master/monitor");
  if (!feed.ok) throw new Error("Local monitor feed unavailable");
  const { events } = (await feed.json()) as { events: { provider: string; kind: string }[] };
  if (
    events.length !== 2 ||
    !events.some((e) => e.provider === "linear" && e.kind === "issue.update") ||
    !events.some((e) => e.provider === "pagerduty" && e.kind === "incident.acknowledged")
  )
    throw new Error("Missing sample monitor events");
}
