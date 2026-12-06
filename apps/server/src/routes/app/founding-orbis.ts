import {
  announceFounding,
  changeFounding,
  FOUNDING_MAX,
  foundingCounts,
  listFounding,
  requireFoundingGranter,
  setShowFoundingBadge,
} from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../../http/errors";
import { type AppDeps, body, createAppRouter, errors, iso, json, noContent, requireSession, security } from "./context";

const tags = ["Founding Orbis"];

/** Limits writes, so a session can't churn the audit log of every workspace. */
const CHANGES_PER_HOUR = { limit: 60, windowMs: 3600_000 };

const Entry = z
  .object({
    email: z.string(),
    joinedAt: z.string(),
    confirmed: z.boolean(),
    founding: z.boolean(),
    foundingAt: z.string().nullable(),
    grantedBy: z.string().nullable().openapi({ description: "Who marked it; null: the operator API, or gone." }),
    invited: z.boolean(),
    hasAccount: z.boolean(),
  })
  .openapi("FoundingEntry");

const List = z
  .object({
    total: z.number().int(),
    waiting: z.number().int(),
    entries: z.array(Entry),
    nextCursor: z.string().nullable(),
  })
  .openapi("FoundingList");

/**
 * Founding Orbis (ADR 0278): the installation's owner marks and unmarks them, on Orbit Cloud too; everyone else gets
 * 403 `founding.not_owner`. Each person chooses whether workspace members see their badge.
 */
export function foundingOrbisRoutes(deps: AppDeps) {
  const { db } = deps;
  const app = createAppRouter(deps);
  app.use("/founding-orbis", requireSession(deps.auth));
  app.use("/me/founding", requireSession(deps.auth));

  app.openapi(
    createRoute({
      method: "get",
      path: "/founding-orbis",
      tags,
      security,
      summary: "The waiting list in invite order, Founding Orbis first",
      description:
        "Only the installation's owner (403 `founding.not_owner`). `founding=only` keeps the Founding Orbis.",
      request: {
        query: z.object({
          founding: z.enum(["only"]).optional(),
          q: z.string().max(320).optional(),
          limit: z.coerce.number().int().min(1).max(200).default(50),
          cursor: z.string().max(400).optional(),
        }),
      },
      responses: { 200: json(List), ...errors },
    }),
    async (c) => {
      await requireFoundingGranter(db, c.get("user").id);
      const { founding, q, limit, cursor } = c.req.valid("query");
      const [counts, page] = await Promise.all([
        foundingCounts(db),
        listFounding(db, { only: founding === "only", q, limit, cursor }),
      ]);
      return c.json(
        {
          ...counts,
          nextCursor: page.nextCursor,
          entries: page.entries.map(({ id: _id, ...e }) => ({
            ...e,
            joinedAt: e.joinedAt.toISOString(),
            foundingAt: iso(e.foundingAt),
          })),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/founding-orbis",
      tags,
      security,
      summary: "Mark or unmark Founding Orbis by address",
      description: `Only the installation's owner (403 \`founding.not_owner\`), never for themselves alone: whoever is marked doesn't choose it. Up to ${FOUNDING_MAX} addresses, as the operator API's \`POST /founding-orbis\`. Recorded with who did it.`,
      request: {
        body: body(
          z.object({
            change: z.enum(["grant", "revoke"]),
            emails: z.array(z.string().max(320)).min(1).max(FOUNDING_MAX),
          }),
        ),
      },
      responses: {
        200: json(
          z.object({
            changed: z.number().int(),
            unchanged: z.number().int(),
            added: z.number().int(),
            accounts: z.number().int(),
            invalid: z.array(z.number().int()),
          }),
        ),
        ...errors,
        429: errorResponse("Too many changes (`rate_limited`)"),
      },
    }),
    async (c) => {
      const userId = c.get("user").id;
      await requireFoundingGranter(db, userId);
      const limit = await deps.adapters.rateLimiter.consume(`founding-orbis:${userId}`, CHANGES_PER_HOUR);
      if (!limit.allowed) return apiError(c, 429, "rate_limited", "Too many changes. Try again later");
      const { change, emails } = c.req.valid("json");
      const { orgIds, ...result } = await changeFounding(db, change, emails, userId);
      await announceFounding(deps.adapters.pubsub, orgIds);
      return c.json(result, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/me/founding",
      tags,
      security,
      summary: "Show or hide your Founding Orbis badge to workspace members",
      description: "Only your own choice; whether you are one is not. On by default.",
      request: { body: body(z.object({ show: z.boolean() })) },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      await setShowFoundingBadge(db, deps.adapters.pubsub, c.get("user").id, c.req.valid("json").show);
      return c.body(null, 204);
    },
  );

  return app;
}
