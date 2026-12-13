import { and, eq, gt, isNull, schema } from "@cyryx-orbit/db";
import {
  ForbiddenError,
  holdsSecret,
  managesAgent,
  NotFoundError,
  randomToken,
  recordAudit,
  requireAgentDetails,
  requirePermission,
  sha256,
} from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { requestLimitIp } from "../../http/client-ip";
import { apiError, errorResponse } from "../../http/errors";
import { type AppDeps, body, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const { agents, orbiCopies: copies, organizations } = schema;
const path = "/organizations/{orgId}/agents/{agentId}/copy-link";
const params = OrgParams.extend({ agentId: z.uuid() });
const tags = ["Agents"];
const fields = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\r\n]+$/),
  role: z
    .string()
    .trim()
    .max(120)
    .regex(/^[^\r\n]*$/),
  instructions: z.string().trim().min(1).max(6000),
});
const limited = { 429: errorResponse("Too many requests") };
const available = () => and(isNull(agents.deletedAt), isNull(agents.archivedAt), isNull(agents.builtin));
const noLink = () => new NotFoundError("Copy unavailable");

// Never serialize the actual agent. Even the reviewed text is user-supplied, not verified safe.
function risky(value: string, multiline = false) {
  const visible = multiline ? value.replace(/[\r\n\t]/g, "") : value;
  return (
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(visible) ||
    /https?:\/\/|www\.|@\S+|bearer\s+\S+/i.test(value) ||
    /(?:password|senha|passwd|secret|api[_ -]?key|token|(?:\b|_)key)["']?\s*[:=]/i.test(value) ||
    holdsSecret(new TextEncoder().encode(value))
  );
}

export function orbiCopyRoutes(deps: AppDeps) {
  const { db, config } = deps;
  const app = createAppRouter(deps);
  const manage = async (userId: string, orgId: string, agentId: string) => {
    const membership = await requirePermission(db, userId, orgId, "administrator");
    const agent = await requireAgentDetails(db, userId, orgId, agentId);
    if (!managesAgent(agent, userId, membership)) throw new ForbiddenError();
    if (agent.builtin || agent.archivedAt || agent.deletedAt) throw noLink();
  };
  app.use("/organizations/:orgId/agents/:agentId/copy-link", requireSession(deps.auth));
  app.openapi(
    createRoute({
      method: "get",
      path,
      tags,
      security,
      summary: "Check a reviewed Orbi link without recovering its secret",
      request: { params },
      responses: { 200: json(z.object({ published: z.boolean(), expiresAt: z.string().nullable() })), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      await manage(c.get("user").id, orgId, agentId);
      const [row] = await db
        .select({ expiresAt: copies.expiresAt })
        .from(copies)
        .where(and(eq(copies.orgId, orgId), eq(copies.agentId, agentId), gt(copies.expiresAt, new Date())));
      c.header("Cache-Control", "no-store");
      return c.json({ published: !!row, expiresAt: row?.expiresAt.toISOString() ?? null }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path,
      tags,
      security,
      summary: "Replace the reviewed Orbi snapshot and invalidate the old link",
      request: { params, body: body(fields.extend({ reviewed: z.literal(true) }).strict()) },
      responses: { 200: json(z.object({ url: z.string(), expiresAt: z.string() })), ...limited, ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      const userId = c.get("user").id;
      await manage(userId, orgId, agentId);
      if (
        !(await deps.adapters.rateLimiter.consume(`copy-publish:${userId}`, { limit: 30, windowMs: 3600_000 })).allowed
      )
        return apiError(c, 429, "rate_limited", "Try again later");
      const { name, role, instructions } = c.req.valid("json");
      if (risky(name) || risky(role) || risky(instructions, true))
        return apiError(
          c,
          400,
          "copy.sensitive",
          "Remove links, addresses, hidden characters and credentials before sharing",
        );
      const token = randomToken(32);
      const expiresAt = new Date(Date.now() + 30 * 86400_000);
      const data = {
        name,
        role,
        instructions,
        createdBy: userId,
        tokenHash: sha256(token),
        ref: crypto.randomUUID(),
        expiresAt,
      };
      await db.transaction(async (tx) => {
        const [active] = await tx
          .select({ id: agents.id })
          .from(agents)
          .where(and(eq(agents.id, agentId), eq(agents.orgId, orgId), available()))
          .for("update");
        if (!active) throw noLink();
        await tx
          .insert(copies)
          .values({ orgId, agentId, ...data })
          .onConflictDoUpdate({ target: copies.agentId, set: data });
        await recordAudit(tx, {
          orgId,
          actor: { type: "person", id: userId },
          action: "agent.copy_published",
          target: { type: "agent", id: agentId },
        });
      });
      c.header("Cache-Control", "no-store");
      return c.json(
        { url: `${config.PUBLIC_URL.replace(/\/$/, "")}/orbi-copy#${token}`, expiresAt: expiresAt.toISOString() },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "delete",
      path,
      tags,
      security,
      summary: "Revoke the link and remove its snapshot",
      request: { params },
      responses: { 200: json(z.object({ revoked: z.boolean() })), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      const userId = c.get("user").id;
      await manage(userId, orgId, agentId);
      const revoked = await db.transaction(async (tx) => {
        const [row] = await tx
          .delete(copies)
          .where(and(eq(copies.orgId, orgId), eq(copies.agentId, agentId)))
          .returning({ id: copies.agentId });
        if (row)
          await recordAudit(tx, {
            orgId,
            actor: { type: "person", id: userId },
            action: "agent.copy_revoked",
            target: { type: "agent", id: agentId },
          });
        return !!row;
      });
      return c.json({ revoked }, 200);
    },
  );
  // The capability is sent only in a JSON body. A crawler GET and HTTP access logs never receive the fragment.
  app.openapi(
    createRoute({
      method: "post",
      path: "/orbi-copy/preview",
      tags,
      summary: "Read only the shared text with a valid link",
      request: { body: body(z.object({ token: z.string().regex(/^[\w-]{43}$/) }).strict()) },
      responses: { 200: json(fields.extend({ ref: z.uuid(), expiresAt: z.string() })), ...limited, ...errors },
    }),
    async (c) => {
      c.header("Cache-Control", "no-store");
      c.header("Referrer-Policy", "no-referrer");
      const ip = requestLimitIp(c.req.raw.headers, config.TRUSTED_PROXIES);
      if (!(await deps.adapters.rateLimiter.consume(`copy-preview:${ip}`, { limit: 60, windowMs: 60_000 })).allowed)
        return apiError(c, 429, "rate_limited", "Try again later");
      const { token } = c.req.valid("json");
      const [row] = await db
        .select({ copy: copies })
        .from(copies)
        .innerJoin(agents, and(eq(copies.orgId, agents.orgId), eq(copies.agentId, agents.id)))
        .innerJoin(organizations, eq(copies.orgId, organizations.id))
        .where(
          and(
            eq(copies.tokenHash, sha256(token)),
            gt(copies.expiresAt, new Date()),
            eq(organizations.standing, "active"),
            isNull(organizations.deletionDueAt),
            available(),
          ),
        );
      if (!row) throw noLink();
      const { createdBy, orgId, agentId, name, role, instructions, ref, expiresAt } = row.copy;
      try {
        await manage(createdBy, orgId, agentId);
      } catch (err) {
        if (err instanceof ForbiddenError || err instanceof NotFoundError) throw noLink();
        throw err;
      }
      return c.json({ name, role, instructions, ref, expiresAt: expiresAt.toISOString() }, 200);
    },
  );
  return app;
}
