import { askLens, lensOptions, MisconfiguredError } from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../../http/errors";
import { type AppDeps, body, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const path = "/organizations/{orgId}/lens";
const tags = ["Lens"];
const Input = z.strictObject({
  target: z.string().regex(/^[a-f0-9]{64}$/),
  question: z.string().trim().min(1).max(2000),
  history: z.array(z.strictObject({ question: z.string().max(2000), answer: z.string().max(8000) })).max(3),
  items: z
    .array(
      z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("text"), data: z.string().min(1).max(8000) }),
        z.strictObject({ kind: z.literal("crop"), data: z.string().min(1).max(4_000_000) }),
      ]),
    )
    .min(1)
    .max(6),
});

export function lensRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/:orgId/lens", requireSession(deps.auth));
  // No provider fallback when the local profile prohibits egress.
  app.use("/organizations/:orgId/lens", async (c, next) => {
    if (deps.config.ORBIT_LOCAL_PROFILE === "private")
      return apiError(c, 403, "lens.private", "External models are disabled in private mode.");
    await next();
  });
  app.openapi(
    createRoute({
      method: "get",
      path,
      tags,
      security,
      summary: "Review the workspace and model before asking Lens",
      request: { params: OrgParams },
      responses: {
        200: json(
          z.object({
            org: z.string(),
            account: z.string(),
            links: z.array(z.string()),
            agents: z.array(
              z.object({ target: z.string(), name: z.string(), model: z.string(), provider: z.string() }),
            ),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const user = c.get("user");
      c.header("Cache-Control", "no-store");
      return c.json({ ...(await lensOptions(deps.db, user.id, c.req.valid("param").orgId)), account: user.email }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path,
      tags,
      security,
      summary: "Review ephemeral observations without running agent tools",
      request: { params: OrgParams, body: body(Input) },
      responses: {
        200: json(z.object({ answer: z.string(), model: z.string(), costNanoUsd: z.number() })),
        429: errorResponse("Too many reviews"),
        ...errors,
      },
    }),
    async (c) => {
      const userId = c.get("user").id;
      const { orgId } = c.req.valid("param");
      const gateway = deps.extras?.context?.gateway;
      if (!gateway) throw new MisconfiguredError("Lens needs a model gateway.", "lens.unavailable");
      if (!(await deps.adapters.rateLimiter.consume("lens:" + userId, { limit: 30, windowMs: 60_000 })).allowed)
        return apiError(c, 429, "rate_limited", "Too many reviews.");
      c.header("Cache-Control", "no-store");
      return c.json(await askLens(deps.db, gateway, userId, orgId, c.req.valid("json"), c.req.raw.signal), 200);
    },
  );
  return app;
}
