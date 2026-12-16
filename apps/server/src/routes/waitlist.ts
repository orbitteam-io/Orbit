import {
  joinPartnerWaitlist,
  PARTNER_ANSWER_MAX_CHARS,
  PARTNER_ANSWER_MAX_PICKS,
  WAITLIST_LOCALES,
} from "@cyryx-orbit/engine";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { cors } from "hono/cors";
import { requestLimitIp } from "../http/client-ip";
import { apiError, errorResponse } from "../http/errors";
import { HUMAN_CHECK_HEADER, humanCheckRefusal, landingOrigins } from "../http/human-check";
import { type AppDeps, allowedOrigins } from "./app/context";

/** Joins per address per hour, and in total per hour. */
const JOIN_PER_IP = { limit: 10, windowMs: 3600_000 };
const JOIN_TOTAL = { limit: 500, windowMs: 3600_000 };
const partners = createRoute({
  method: "post",
  path: "/partners/waitlist",
  tags: ["Public"],
  summary: "Join the partner program's waiting list",
  description:
    "Public, from the landing page's partner page (`LANDING_URL` or our origin, JSON only). Sending it again with the same email updates the entry; no confirmation email. `answers` holds the form's other questions, each key (`a-z0-9_`) to a text or to the options picked. Guarded by the bot check when this server has one.",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({
            email: z.string().max(254).openapi({ example: "ana@example.com" }),
            name: z.string().max(120).openapi({ example: "Ana Souza" }),
            whatsapp: z.string().max(40).openapi({ example: "+5511912345678" }),
            locale: z.enum(WAITLIST_LOCALES).optional(),
            answers: z
              .record(
                z.string().max(40),
                z.union([
                  z.string().max(PARTNER_ANSWER_MAX_CHARS),
                  z.array(z.string().max(100)).max(PARTNER_ANSWER_MAX_PICKS),
                ]),
              )
              .optional()
              .openapi({ example: { clients: "6-20", segments: ["health", "retail"], consent: "yes" } }),
          }),
        },
      },
    },
  },
  responses: {
    202: {
      description: "On the list",
      content: { "application/json": { schema: z.object({ ok: z.literal(true) }) } },
    },
    400: errorResponse(
      "Invalid email (`invalid_email`), name (`invalid_name`), WhatsApp (`invalid_whatsapp`) or body (`invalid_request`)",
    ),
    403: errorResponse(
      "Not from our origin (`bad_origin`), or the bot check refused (`human_check`, `human_check_blocked`)",
    ),
    429: errorResponse("Too many attempts (`rate_limited`)"),
  },
});

/**
 * The partner program has its own form on the landing page. Only its
 * route answers it through CORS: JSON only, no cookies.
 */
export function registerWaitlist(api: OpenAPIHono, deps: AppDeps) {
  const { config } = deps;
  const landing = landingOrigins(config.LANDING_URL);
  const origins = new Set([...allowedOrigins(config), ...landing]);
  const { rateLimiter, humanCheck } = deps.adapters;
  if (landing.length) {
    const landingCors = cors({
      origin: landing,
      allowMethods: ["POST"],
      allowHeaders: ["content-type", HUMAN_CHECK_HEADER],
      maxAge: 600,
    });
    api.use("/partners/waitlist", landingCors);
  }

  api.openapi(partners, async (c) => {
    const origin = c.req.header("origin");
    if (!origin || !origins.has(origin)) return apiError(c, 403, "bad_origin", "Cross-origin request refused");
    const ip = requestLimitIp(c.req.raw.headers, config.TRUSTED_PROXIES);
    if (!(await rateLimiter.consume(`partner-waitlist:${ip}`, JOIN_PER_IP)).allowed)
      return apiError(c, 429, "rate_limited", "Too many requests. Try again later.");
    const refused = await humanCheckRefusal(humanCheck, deps.db, c.req.raw.headers, "waitlist", config.TRUSTED_PROXIES);
    if (refused) return apiError(c, 403, refused.code, refused.message);
    if (!(await rateLimiter.consume("partner-waitlist:all", JOIN_TOTAL)).allowed)
      return apiError(c, 429, "rate_limited", "Too many requests. Try again later.");
    await joinPartnerWaitlist(deps.db, c.req.valid("json"));
    return c.json({ ok: true as const }, 202);
  });
}
