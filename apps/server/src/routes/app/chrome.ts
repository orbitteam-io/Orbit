import { createChromeLink, listChromeLinks, revokeChromeLink } from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../../http/errors";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const tags = ["Chrome"];

/** Codes made per person an hour: each is one click on the extension's Connect. */
const CODES_PER_HOUR = { limit: 20, windowMs: 3600_000 };

const Link = z
  .object({
    id: z.string(),
    name: z.string(),
    connected: z.boolean(),
    createdAt: z.string(),
    lastSeenAt: z.string().nullable(),
  })
  .openapi("ChromeLink");

/** The person's own Chrome joined to a workspace through Orbit's extension (ADR 0277 §2). */
export function chromeRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/chrome/links",
      tags,
      security,
      summary: "Start linking your own Chrome to this workspace",
      description:
        "Makes a link and its one-time code (10 minutes). The connect page then moves to `/chrome/connected#code=…`, where Orbit's extension reads the code from its own tab list and redeems it at `POST /api/chrome/v1/redeem`.",
      request: { params: OrgParams },
      responses: {
        200: json(z.object({ link: Link, code: z.string() })),
        429: errorResponse("Too many codes (`rate_limited`)"),
        ...errors,
      },
    }),
    async (c) => {
      const userId = c.get("user").id;
      if (!(await deps.adapters.rateLimiter.consume(`chrome-code:${userId}`, CODES_PER_HOUR)).allowed)
        return apiError(c, 429, "rate_limited", "Too many tries. Try again later.");
      return c.json(await createChromeLink(deps.db, userId, c.req.valid("param").orgId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/chrome/links",
      tags,
      security,
      summary: "Your browsers linked to this workspace",
      request: { params: OrgParams },
      responses: { 200: json(z.object({ links: z.array(Link) })), ...errors },
    }),
    async (c) => c.json({ links: await listChromeLinks(deps.db, c.get("user").id, c.req.valid("param").orgId) }, 200),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/chrome/links/{linkId}",
      tags,
      security,
      summary: "Remove one of your linked browsers",
      description: "Its token stops working and its connection closes at once; the tabs it shared go with it.",
      request: { params: OrgParams.extend({ linkId: z.uuid() }) },
      responses: { 204: { description: "Removed" }, ...errors },
    }),
    async (c) => {
      const { orgId, linkId } = c.req.valid("param");
      await revokeChromeLink(deps.db, c.get("user").id, orgId, linkId);
      deps.extras?.chromeHub?.revoke(linkId);
      return c.body(null, 204);
    },
  );

  return app;
}
