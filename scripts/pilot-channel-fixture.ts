/** Fictitious local users, ephemeral keys and in-process signed requests. No provider credentials or network. */
import { createHmac } from "node:crypto";
import type { Browser, TestServer } from "../apps/server/test/harness";

export async function seedChannelPilot(server: TestServer, owner: Browser, orgId: string, agentId: string) {
  if (
    process.env.TEST_DATABASE_URL ||
    process.env.NODE_ENV === "production" ||
    server.config.ORBIT_CHANNEL_INSTALLATIONS
  )
    throw new Error("Refusing to replace an existing channel installation");
  const person = (await (await owner("/api/app/me")).json()) as { user: { id: string } };
  const base = "/api/app/organizations/" + orgId + "/master/meetings";
  const installs = (["slack", "teams"] as const).map((provider) => ({
    provider,
    id: "fixture-" + provider,
    appId: "sample-app",
    tenant: "sample-tenant",
    botId: "sample-orbi",
    orgId,
    agentId,
    bindings: [{ actor: "sample-actor", userId: person.user.id, privateReview: true }],
    conversations: ["sample-conversation"],
    expiresAt: new Date(Date.now() + 7_200_000).toISOString(),
    secret: crypto.randomUUID() + crypto.randomUUID(),
  }));
  server.config.ORBIT_CHANNEL_INSTALLATIONS = JSON.stringify(installs);
  const links = (await (await owner(base)).json()) as { reviewLinks: { scope: string; version: number }[] };
  if (links.reviewLinks.length !== 2) throw new Error("Missing local sample binding");
  for (const { scope, version } of links.reviewLinks) {
    const accepted = await owner(base + "/inbox", { json: { op: "enable", scope, version, authorized: true } });
    if (!accepted.ok) throw new Error("Failed to initialize private sample");
  }
  for (const i of installs) {
    const teams = i.provider === "teams";
    const now = Date.now();
    const stamp = String(Math.floor(now / 1000));
    const body = JSON.stringify(
      teams
        ? {
            type: "message",
            id: "sample-activity",
            channelId: "msteams",
            timestamp: new Date(now).toISOString(),
            recipient: { id: i.botId },
            from: { id: "sample-actor" },
            conversation: { id: "private-sample", conversationType: "personal", tenantId: i.tenant },
            channelData: { tenant: { id: i.tenant } },
            text: "[Teste local] Podemos revisar o cronograma da campanha na quinta-feira?",
            textFormat: "plain",
          }
        : {
            type: "event_callback",
            team_id: i.tenant,
            api_app_id: i.appId,
            event_id: "sample-event",
            event: {
              type: "app_mention",
              user: "sample-actor",
              channel: "sample-conversation",
              ts: (now / 1000).toFixed(3),
              text: "[Teste local] Quem vai revisar a capa da campanha antes do lançamento?",
            },
          },
    );
    const prefix = teams ? "x-orbit-" : "x-slack-";
    const context = teams ? "v1:" + i.id + ":" + i.appId + ":" : "v0:";
    const hmac = createHmac("sha256", i.secret)
      .update(context + stamp + ":" + body)
      .digest("hex");
    const response = await server.app.request("/api/orbit-channel/" + i.id, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        [prefix + "request-timestamp"]: stamp,
        [prefix + "signature"]: (teams ? "v1=" : "v0=") + hmac,
      },
    });
    if (response.status !== 204) throw new Error("Sample event was not accepted");
  }
  const after = (await (await owner(base)).json()) as { inbox: { review?: unknown }[] };
  if (after.inbox.filter((item) => item.review).length !== 2) throw new Error("Missing sample event");
}
