import { redeemChromeCode } from "@cyryx-orbit/engine";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { requestLimitIp } from "../http/client-ip";
import { apiError, errorResponse } from "../http/errors";
import { type AppDeps, json } from "./app/context";

const tags = ["Chrome"];
/** Redeems tried per address a minute: a code is long and random, so this only keeps guessing slow. */
const REDEEM_LIMIT = { limit: 10, windowMs: 60_000 };

/** Only a browser extension calls it (its origin), never a web page: a page could only guess a code anyway. */
export const isExtensionOrigin = (origin: string | null | undefined) =>
  !!origin && /^(chrome-extension|moz-extension|safari-web-extension):\/\/[\w.-]+$/i.test(origin);

/**
 * Orbit's browser extension trades the one-time code of the connect page for its token (ADR 0277 §2). No cookie, no
 * CSRF: the code is the proof, and it works once.
 */
export function registerChromeRoutes(api: OpenAPIHono, deps: AppDeps) {
  api.use("/chrome/v1/redeem", async (c, next) => {
    const origin = c.req.header("origin");
    if (!isExtensionOrigin(origin)) return apiError(c, 403, "forbidden", "Only Orbit's extension connects here");
    if (c.req.method === "OPTIONS") {
      return c.body(null, 204, {
        "access-control-allow-origin": origin as string,
        "access-control-allow-methods": "POST, OPTIONS",
        "access-control-allow-headers": "content-type",
        "access-control-max-age": "600",
      });
    }
    await next();
    c.res.headers.set("access-control-allow-origin", origin as string);
    c.res.headers.set("vary", "origin");
  });

  api.openapi(
    createRoute({
      method: "post",
      path: "/chrome/v1/redeem",
      tags,
      summary: "Orbit's extension trades a connect code for its token",
      request: {
        body: {
          content: {
            "application/json": {
              schema: z.object({
                code: z.string().min(1).max(200),
                name: z
                  .string()
                  .max(200)
                  .optional()
                  .openapi({ description: 'The browser\'s name ("Chrome on Windows").' }),
              }),
            },
          },
          required: true,
        },
      },
      responses: {
        200: json(
          z.object({
            token: z.string(),
            linkId: z.string(),
            org: z.object({ id: z.string(), name: z.string() }),
            person: z.object({ name: z.string() }),
          }),
        ),
        400: errorResponse("The code expired or was used (`chrome.code_invalid`)"),
        403: errorResponse("Not called by a browser extension"),
        429: errorResponse("Too many tries"),
      },
    }),
    async (c) => {
      const ip = requestLimitIp(c.req.raw.headers, deps.config.TRUSTED_PROXIES);
      if (!(await deps.adapters.rateLimiter.consume(`chrome-redeem:${ip}`, REDEEM_LIMIT)).allowed)
        return apiError(c, 429, "rate_limited", "Too many tries. Try again in a minute.");
      const input = c.req.valid("json");
      return c.json(await redeemChromeCode(deps.db, { code: input.code, name: input.name ?? "" }), 200);
    },
  );
}
