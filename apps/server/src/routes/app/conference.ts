import { createHmac } from "node:crypto";
import { channelTopic, userTopic } from "@cyryx-orbit/adapters";
import { and, eq, isNull, schema, sql } from "@cyryx-orbit/db";
import { callAssistants, callRecap, requireCallMember } from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../../http/errors";
import { type AppDeps, body, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const base = "/organizations/{orgId}/channels/{channelId}/call";
const params = OrgParams.extend({ channelId: z.uuid() });
const tags = ["Conversation calls"];
const input = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("presence"),
    device: z.uuid(),
    state: z.enum(["join", "active", "leave"]),
    mic: z.boolean(),
    camera: z.boolean(),
    orbiCallId: z.uuid().optional(),
    speakerId: z.uuid().optional(),
    startedAt: z.number().int().positive().optional(),
  }),
  z.strictObject({
    action: z.literal("signal"),
    device: z.uuid(),
    recipient: z.string().min(1).max(128),
    target: z.uuid(),
    kind: z.enum(["offer", "answer", "candidate"]),
    payload: z.string().min(1).max(48000),
  }),
]);
const ice = z.object({ urls: z.string(), username: z.string().optional(), credential: z.string().optional() });
function iceServers(deps: AppDeps, userId: string) {
  const urls =
    deps.config.CALL_ICE_URLS?.split(",")
      .map((x) => x.trim())
      .filter(Boolean) ?? [];
  const secret = deps.config.CALL_TURN_SECRET;
  const username = `${Math.floor(Date.now() / 1000) + 3600}:${userId}`;
  return urls
    .filter((url) => url.startsWith("stun:") || secret)
    .map((url) =>
      url.startsWith("stun:")
        ? { urls: url }
        : {
            urls: url,
            username,
            credential: createHmac("sha1", secret ?? "")
              .update(username)
              .digest("base64"),
          },
    );
}
export function conferenceRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  app.openapi(
    createRoute({
      method: "post",
      path: base,
      tags,
      security,
      summary: "Join a conversation call or signal a participant",
      request: { params, body: body(input) },
      responses: {
        200: json(z.object({ iceServers: z.array(ice) })),
        429: errorResponse("Too many call updates"),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, channelId } = c.req.valid("param");
      const user = c.get("user");
      const data = c.req.valid("json");
      c.header("Cache-Control", "private, no-store");
      const limit = await deps.adapters.rateLimiter.consume(`calls:${user.id}:${data.action}`, {
        limit: data.action === "presence" ? 60 : 300,
        windowMs: 60000,
      });
      if (!limit.allowed) return apiError(c, 429, "rate_limited", "Too many call updates.");
      await requireCallMember(deps.db, orgId, channelId, user.id);
      const sender = { channelId, userId: user.id, name: user.name.slice(0, 100), device: data.device };
      if (data.action === "presence") {
        // Publish only a verified, explicitly shared channel session. Never broadcast the private call log or plan.
        let orbis: { agentId: string; name: string }[] = [];
        let since = Date.now();
        if (data.orbiCallId && data.state !== "leave") {
          const a = schema.orbiCalls;
          const [call] = await deps.db
            .select({ members: a.participants, start: a.startedAt })
            .from(a)
            .where(
              and(
                eq(a.orgId, orgId),
                eq(a.channelId, channelId),
                eq(a.userId, user.id),
                eq(a.id, data.orbiCallId),
                isNull(a.endedAt),
                sql`${a.lastActiveAt} > now() - interval '2 minutes'`,
              ),
            );
          if (!call) return apiError(c, 403, "call.unavailable", "Call unavailable.");
          const m = schema.channelMembers;
          const rows = await deps.db
            .select({ agentId: m.agentId })
            .from(m)
            .where(and(eq(m.orgId, orgId), eq(m.channelId, channelId)));
          const allowed = new Set(rows.map((r) => r.agentId));
          orbis = call.members
            .filter((p) => allowed.has(p.agentId))
            .map(({ agentId, name }) => ({ agentId, name: name.slice(0, 80) }));
          if (!orbis.length || orbis.length !== call.members.length)
            return apiError(c, 403, "call.unavailable", "Call unavailable.");
          since = call.start.getTime();
        } else if (data.startedAt) since = Math.min(since, Math.max(since - 86400000, data.startedAt));
        await deps.adapters.pubsub.publish(channelTopic(channelId), {
          startedAt: since,
          orbis,
          speakerId: orbis.find((p) => p.agentId === data.speakerId)?.agentId,
          ...sender,
          type: "call.presence",
          state: data.state,
          mic: data.mic,
          camera: data.camera,
        });
        return c.json({ iceServers: data.state === "join" ? iceServers(deps, user.id) : [] }, 200);
      }
      await requireCallMember(deps.db, orgId, channelId, data.recipient);
      // Only the intended participant receives network candidates and session descriptions.
      // Bound each event below the PostgreSQL NOTIFY payload limit.
      const bytes = Buffer.from(data.payload).toString("base64");
      const id = crypto.randomUUID();
      const count = Math.ceil(bytes.length / 5000);
      for (let i = 0; i < count; i++) {
        await deps.adapters.pubsub.publish(userTopic(orgId, data.recipient), {
          ...sender,
          type: "call.signal",
          target: data.target,
          kind: data.kind,
          id,
          i,
          count,
          data: bytes.slice(i * 5000, (i + 1) * 5000),
        });
      }
      return c.json({ iceServers: [] }, 200);
    },
  );
  const options = {
    hub: deps.extras?.sandbox?.machines?.hub,
    gateway: deps.extras?.context?.gateway,
    allowedProviders: deps.config.ORBIT_MODEL_PROVIDERS,
  };
  app.openapi(
    createRoute({
      method: "get",
      path: base + "/assistants",
      tags,
      security,
      summary: "List eligible Orbis in this conversation",
      request: { params },
      responses: {
        200: json(
          z.object({ agents: z.array(z.object({ id: z.uuid(), name: z.string(), kind: z.enum(["plan", "api"]) })) }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, channelId } = c.req.valid("param");
      c.header("Cache-Control", "no-store");
      return c.json({ agents: await callAssistants(deps.db, orgId, channelId, c.get("user").id, options) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: base + "/recap",
      tags,
      security,
      summary: "Ask a conversation Orbi about reviewed call notes",
      request: {
        params,
        body: body(
          z.strictObject({
            agentId: z.uuid(),
            language: z.enum(["pt", "en"]),
            text: z.string().trim().min(1).max(6000),
            question: z.string().max(500).optional(),
            allowApi: z.boolean(),
          }),
        ),
      },
      responses: {
        200: json(z.object({ summary: z.string(), tasks: z.array(z.string()) })),
        429: errorResponse("Too many requests"),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, channelId } = c.req.valid("param");
      const user = c.get("user");
      const limit = await deps.adapters.rateLimiter.consume(`call-recap:${user.id}`, { limit: 10, windowMs: 60000 });
      if (!limit.allowed) return apiError(c, 429, "rate_limited", "Too many requests.");
      c.header("Cache-Control", "no-store");
      return c.json(
        await callRecap(deps.db, orgId, channelId, user.id, c.req.valid("json"), {
          ...options,
          signal: c.req.raw.signal,
        }),
        200,
      );
    },
  );
  return app;
}
