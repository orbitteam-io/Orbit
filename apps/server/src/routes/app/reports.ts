import { createHash } from "node:crypto";
import {
  commentOnReport,
  type DashboardDeps,
  previewReport,
  publishReport,
  removeReportComment,
  reportState,
  revokeReport,
  unlockReport,
} from "@cyryx-orbit/engine";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../../http/errors";
import { type AppDeps, body, createAppRouter, errors, json, noContent, requireSession, security } from "./context";
import { DashboardParams } from "./dashboard-schemas";

const tags = ["Dashboards"];
const state = z.object({
  canPublish: z.boolean(),
  canComment: z.boolean(),
  expiresAt: z.string().nullable(),
  comments: z.array(
    z.object({
      id: z.uuid(),
      widgetId: z.uuid(),
      author: z.string(),
      mine: z.boolean(),
      body: z.string(),
      excerpt: z.string(),
      createdAt: z.string(),
    }),
  ),
});
const path = "/organizations/{orgId}/dashboards/{dashboardId}/report";
const comment = z
  .object({ widgetId: z.uuid(), excerpt: z.string().max(240), body: z.string().trim().min(1).max(2000) })
  .strict();
const publish = z
  .object({
    password: z.string().min(12).max(128),
    days: z.number().int().min(1).max(30),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

export function dashboardReportRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const boards: DashboardDeps = { db: deps.db, pubsub: deps.adapters.pubsub };
  app.openapi(
    createRoute({
      method: "get",
      path,
      tags,
      security,
      summary: "Private report discussion and publication status",
      request: { params: DashboardParams },
      responses: { 200: json(state), ...errors },
    }),
    async (c) => {
      const { orgId, dashboardId } = c.req.valid("param");
      return c.json(await reportState(deps.db, c.get("user").id, orgId, dashboardId), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: `${path}/comments`,
      tags,
      security,
      summary: "Comment on a section or selection",
      request: { params: DashboardParams, body: body(comment) },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, dashboardId } = c.req.valid("param");
      await commentOnReport(deps.db, c.get("user").id, orgId, dashboardId, c.req.valid("json"));
      return c.body(null, 204);
    },
  );
  app.openapi(
    createRoute({
      method: "delete",
      path: `${path}/comments/{commentId}`,
      tags,
      security,
      summary: "Remove a report comment",
      request: { params: DashboardParams.extend({ commentId: z.uuid() }) },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, dashboardId, commentId } = c.req.valid("param");
      await removeReportComment(deps.db, c.get("user").id, orgId, dashboardId, commentId);
      return c.body(null, 204);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: `${path}/preview`,
      tags,
      security,
      summary: "Review the exact static snapshot before publishing",
      request: { params: DashboardParams },
      responses: { 200: json(z.object({ html: z.string(), digest: z.string() })), ...errors },
    }),
    async (c) => {
      const { orgId, dashboardId } = c.req.valid("param");
      return c.json(await previewReport(boards, c.get("user").id, orgId, dashboardId), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: `${path}/publication`,
      tags,
      security,
      summary: "Publish a password-protected snapshot and invalidate the previous link",
      request: { params: DashboardParams, body: body(publish) },
      responses: {
        429: errorResponse("Too many requests"),
        200: json(z.object({ url: z.string(), expiresAt: z.string() })),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, dashboardId } = c.req.valid("param");
      const userId = c.get("user").id;
      const url = new URL(deps.config.PUBLIC_URL);
      if (url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
        return apiError(c, 403, "report.https", "Publishing requires HTTPS");
      if (
        !(await deps.adapters.rateLimiter.consume(`report:publish:${userId}`, { limit: 10, windowMs: 60_000 })).allowed
      )
        return apiError(c, 429, "rate_limited", "Too many requests");
      const result = await publishReport(boards, userId, orgId, dashboardId, c.req.valid("json"));
      return c.json({ url: new URL(`/api/reports/${result.token}`, url).href, expiresAt: result.expiresAt }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "delete",
      path: `${path}/publication`,
      tags,
      security,
      summary: "Revoke access to a published snapshot",
      request: { params: DashboardParams },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, dashboardId } = c.req.valid("param");
      await revokeReport(deps.db, c.get("user").id, orgId, dashboardId);
      return c.body(null, 204);
    },
  );
  return app;
}

/** The link never authenticates a session. A password only unlocks one response and never appears in the URL. */
export function registerPublicReports(api: OpenAPIHono, deps: AppDeps) {
  const form = (message: string) =>
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Orbit · Report</title><style>body{font:16px system-ui;color-scheme:light dark;background:Canvas;color:CanvasText;max-width:420px;margin:14vh auto;padding:24px}input,button{display:block;padding:12px;font:inherit;margin-top:10px;width:100%;box-sizing:border-box}button{cursor:pointer;background:#5046bc;color:white;border:0;border-radius:8px}</style><h1>Orbit · Report</h1><p role="status">${message}</p><form method="post"><label>Report password<input type="password" name="password" maxlength="128" required autocomplete="off"></label><button>Open report</button></form></html>`;
  api.on(["GET", "POST"], "/reports/:token", async (c) => {
    const token = c.req.param("token") ?? "";
    c.header("Cache-Control", "private, no-store");
    c.header("X-Robots-Tag", "noindex, nofollow, noarchive");
    c.header("Referrer-Policy", "no-referrer");
    c.header(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'",
    );
    if (!/^[a-f0-9]{64}$/.test(token)) return c.notFound();
    if (c.req.method === "GET") return c.html(form(""));
    if (!c.req.header("content-type")?.startsWith("application/x-www-form-urlencoded"))
      return c.text("Invalid request", 415);
    if ((c.req.header("sec-fetch-site") ?? "same-origin") === "cross-site") return c.text("Invalid origin", 403);
    const key = createHash("sha256").update(token).digest("hex");
    if (!(await deps.adapters.rateLimiter.consume(`report:read:${key}`, { limit: 10, windowMs: 60_000 })).allowed)
      return c.html(form("Please try again in a minute."), 429);
    const password = new URLSearchParams(await c.req.text()).get("password") ?? "";
    const html = await unlockReport(deps.db, token, password);
    return html ? c.html(html) : c.html(form("Wrong password or unavailable report."), 403);
  });
}
