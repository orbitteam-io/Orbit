import { EARLY_ACCESS_TTL_DAYS, inviteAsMember, MEMBER_INVITE_OUTCOMES, memberInvites } from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../../http/errors";
import { type AppDeps, body, createAppRouter, errors, json, requireSession, security } from "./context";

/** Sends one person may try an hour, whatever they answer: the quota bounds what goes out, this bounds the tries. */
const SENDS_PER_HOUR = { limit: 20, windowMs: 3600_000 };

const Invite = z
  .object({
    id: z.uuid(),
    email: z.string(),
    state: z.enum(["sent", "expired", "signed_up"]).openapi({
      description: "`signed_up`: its address has an account now; `expired`: the link no longer works; else `sent`.",
    }),
    sentAt: z.string(),
    expiresAt: z.string(),
  })
  .openapi("EarlyInvite");

const Invites = z
  .object({
    closed: z.enum(["off", "open", "not_eligible"]).nullable().openapi({
      description:
        "Why none can be sent now: `off` (this server gives none), `open` (anyone can sign up), `not_eligible` (no workspace of yours is active yet, or your address isn't confirmed); null: they can, while some are left.",
    }),
    quota: z.number().int().min(0),
    left: z.number().int().min(0),
    days: z.number().int().openapi({ description: "How long each link works." }),
    invites: z.array(Invite),
  })
  .openapi("EarlyInvites");

/**
 * Early-access invitations a person sends from the app (ADR 0078 addendum of 2026-12-01): while sign-up is by
 * invitation, each person has `EARLY_ACCESS_MEMBER_INVITES` of them, once a workspace they own is active.
 */
export function earlyInviteRoutes(deps: AppDeps) {
  const { db, config } = deps;
  const app = createAppRouter(deps);
  app.use("/account/invites", requireSession(deps.auth));
  // No email, no link: the server gives none, as the operator API refuses (`early_access.no_email`).
  const policy = () => ({
    quota: deps.adapters.email.delivers ? config.EARLY_ACCESS_MEMBER_INVITES : 0,
    allowSignup: config.ALLOW_SIGNUP,
  });

  app.openapi(
    createRoute({
      method: "get",
      path: "/account/invites",
      tags: ["Account"],
      security,
      summary: "Your early-access invitations",
      description: "How many you have left, whether you can send one now, and the ones you sent, newest first.",
      responses: { 200: json(Invites), ...errors },
    }),
    async (c) => {
      const mine = await memberInvites(db, c.get("user").id, policy());
      return c.json(
        {
          ...mine,
          days: EARLY_ACCESS_TTL_DAYS,
          invites: mine.invites.map((i) => ({
            ...i,
            sentAt: i.sentAt.toISOString(),
            expiresAt: i.expiresAt.toISOString(),
          })),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/account/invites",
      tags: ["Account"],
      security,
      summary: "Send an early-access invitation",
      description:
        "Emails the address a link to create an account and a workspace, valid 14 days, and uses one of your invitations. `already_invited` uses none: that address has an invitation or an account with access already. 403 `invites.off` or `invites.not_eligible`, 409 `invites.open` or `invites.none_left`, 400 `invites.invalid_email` or `invites.own_email`.",
      request: { body: body(z.object({ email: z.string().max(320) })) },
      responses: {
        200: json(z.object({ outcome: z.enum(MEMBER_INVITE_OUTCOMES), left: z.number().int().min(0) })),
        429: errorResponse("Too many tries (`rate_limited`)"),
        ...errors,
      },
    }),
    async (c) => {
      const userId = c.get("user").id;
      if (!(await deps.adapters.rateLimiter.consume(`early-invites:${userId}`, SENDS_PER_HOUR)).allowed)
        return apiError(c, 429, "rate_limited", "Too many tries. Try again later.");
      const sent = await inviteAsMember(db, {
        userId,
        email: c.req.valid("json").email,
        publicUrl: config.PUBLIC_URL,
        policy: policy(),
      });
      return c.json(sent, 200);
    },
  );

  return app;
}
