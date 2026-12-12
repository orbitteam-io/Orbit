import { createRoute, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../../http/errors";
import { charmsFor } from "../../realtime/charm";
import { type AppDeps, body, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const path = "/organizations/{orgId}/charms";
const tags = ["Charms"];
const Device = z.object({ id: z.uuid(), name: z.string(), expires: z.number() });
const claim = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-HJ-NP-Z]{6}$/),
  name: z.string().trim().min(1).max(48),
  language: z.string().regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/),
});
const replies = { 200: json(z.object({ charms: z.array(Device) })), ...errors, 429: errorResponse("Try again later") };
export function charmRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  const chars = charmsFor(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  app.openapi(
    createRoute({
      method: "get",
      path,
      tags,
      security,
      summary: "My connected Charms",
      request: { params: OrgParams },
      responses: replies,
    }),
    async (c) => {
      const { orgId } = c.req.valid("param"),
        userId = c.get("user").id;
      await chars.member(userId, orgId);
      c.header("cache-control", "no-store");
      return c.json({ charms: chars.list(userId, orgId) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path,
      tags,
      security,
      summary: "Link a Charm to my agent DMs for this connection",
      request: { params: OrgParams, body: body(claim) },
      responses: replies,
    }),
    async (c) => {
      const { orgId } = c.req.valid("param"),
        userId = c.get("user").id;
      const { code, name, language } = c.req.valid("json");
      const reason = await chars.claim(code, { name, userId, orgId, language });
      if (reason === "rate_limited") return apiError(c, 429, reason, "Try again later");
      if (reason) return apiError(c, 409, reason, "Cannot connect this Charm");
      return c.json({ charms: chars.list(userId, orgId) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: `${path}/{charmId}`,
      tags,
      security,
      summary: "Locate or disconnect my Charm",
      request: {
        params: OrgParams.extend({ charmId: z.uuid() }),
        body: body(z.object({ action: z.enum(["ring", "remove"]) })),
      },
      responses: replies,
    }),
    async (c) => {
      const { orgId, charmId } = c.req.valid("param"),
        userId = c.get("user").id;
      const { action } = c.req.valid("json");
      if (action === "ring") {
        await chars.member(userId, orgId);
        if (!(await deps.adapters.rateLimiter.consume(`charm-ring:${userId}`, { limit: 6, windowMs: 60000 })).allowed)
          return apiError(c, 429, "rate_limited", "Try again later");
      }
      if (!chars.action(userId, orgId, charmId, action)) return apiError(c, 404, "not_found", "Charm not connected");
      return c.json({ charms: chars.list(userId, orgId) }, 200);
    },
  );
  return app;
}
