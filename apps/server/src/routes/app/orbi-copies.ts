import { and, type Database, eq, gt, isNull, schema } from "@cyryx-orbit/db";
import {
  ForbiddenError,
  hasLearnedSection,
  holdsSecret,
  managesAgent,
  NotFoundError,
  publishAgentsChanged,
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
import { pilotEnabled, pilotWorkspace } from "./master-flags";
import { lockTemplate, visibleCatalogue } from "./master-governance";
import { addReviewInbox } from "./review-inbox";
import { installReviewed, Process, Receipt, ReviewInput, type Snapshot } from "./reviewed-processes";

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
  const growth = (orgId: string) => pilotEnabled(config, "growth") && pilotWorkspace(config, orgId);
  const manage = async (userId: string, orgId: string, agentId: string, executor = db) => {
    const membership = await requirePermission(executor, userId, orgId, "administrator");
    const agent = await requireAgentDetails(executor, userId, orgId, agentId);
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
      responses: {
        200: json(
          z.object({
            published: z.boolean(),
            expiresAt: z.string().nullable(),
            processEnabled: z.boolean().optional(),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      await manage(c.get("user").id, orgId, agentId);
      const [row] = await db
        .select({ expiresAt: copies.expiresAt })
        .from(copies)
        .where(and(eq(copies.orgId, orgId), eq(copies.agentId, agentId), gt(copies.expiresAt, new Date())));
      c.header("Cache-Control", "no-store");
      return c.json(
        {
          published: !!row,
          expiresAt: row?.expiresAt.toISOString() ?? null,
          ...(growth(orgId) ? { processEnabled: true } : {}),
        },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path,
      tags,
      security,
      summary: "Replace the reviewed Orbi snapshot and invalidate the old link",
      request: {
        params,
        body: body(fields.extend({ reviewed: z.literal(true), process: Process.optional() }).strict()),
      },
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
      const { name, role, instructions, process } = c.req.valid("json");
      if (process && !growth(orgId)) throw noLink();
      if (
        risky(name) ||
        risky(role) ||
        risky(instructions, true) ||
        hasLearnedSection(instructions) ||
        (process && [process.skill, process.example, process.routine].some((v) => risky(v, true)))
      )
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
        process: process ?? null,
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
      responses: {
        200: json(fields.extend({ ref: z.uuid(), expiresAt: z.string(), process: Process.optional() })),
        ...limited,
        ...errors,
      },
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
      if (row.copy.process && !growth(orgId)) throw noLink();
      return c.json(
        {
          name,
          role,
          instructions,
          ref,
          expiresAt: expiresAt.toISOString(),
          ...(row.copy.process ? { process: Process.parse(row.copy.process) } : {}),
        },
        200,
      );
    },
  );
  const installPath = "/organizations/{orgId}/orbi-copy/install";
  const cataloguePath = "/organizations/{orgId}/master/growth";
  app.use("/organizations/:orgId/orbi-copy/install", requireSession(deps.auth));
  app.use("/organizations/:orgId/master/growth", requireSession(deps.auth));
  app.openapi(
    createRoute({
      method: "get",
      path: cataloguePath,
      tags,
      security,
      summary: "Closed catalogue of reviewed processes",
      request: { params: OrgParams },
      responses: {
        200: json(z.object({ templates: z.array(fields.extend({ ref: z.string(), process: Process.optional() })) })),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      if (!growth(orgId)) throw noLink();
      await requirePermission(db, c.get("user").id, orgId, "read");
      c.header("Cache-Control", "no-store");
      return c.json({ templates: await visibleCatalogue(db, orgId) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: cataloguePath,
      tags,
      security,
      summary: "Flag a catalogue revision for workspace review",
      request: {
        params: OrgParams,
        body: body(
          z.object({ template: z.string().max(64), reason: z.enum(["safety", "accuracy", "other"]) }).strict(),
        ),
      },
      responses: { 200: json(z.object({ reported: z.boolean() })), ...limited, ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      if (!growth(orgId)) throw noLink();
      const userId = c.get("user").id;
      await requirePermission(db, userId, orgId, "read");
      const { template, reason } = c.req.valid("json");
      if (!(await visibleCatalogue(db, orgId)).some((t) => t.ref === template)) throw noLink();
      if (
        !(await deps.adapters.rateLimiter.consume(`copy-report:${userId}`, { limit: 10, windowMs: 3600_000 })).allowed
      )
        return apiError(c, 429, "rate_limited", "Try again later");
      await recordAudit(db, {
        orgId,
        actor: { type: "person", id: userId },
        action: "agent.template_reported",
        target: { type: "template", id: null },
        details: { template, reason },
      });
      return c.json({ reported: true }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: installPath,
      tags,
      security,
      summary: "Review or install one immutable copy in this workspace",
      request: { params: OrgParams, body: body(ReviewInput) },
      responses: { 200: json(Receipt), ...limited, ...errors },
    }),
    async (c) => {
      c.header("Cache-Control", "no-store");
      const { orgId } = c.req.valid("param");
      const userId = c.get("user").id;
      const { source, decision } = c.req.valid("json");
      if (!(await deps.adapters.rateLimiter.consume(`copy-install:${userId}`, { limit: 60, windowMs: 60_000 })).allowed)
        return apiError(c, 429, "rate_limited", "Try again later");
      await requirePermission(db, userId, orgId, "create_agents");
      const receipt = await db.transaction(async (raw) => {
        const tx: Database = raw;
        let policyVersion = 0;
        let snapshot: Snapshot;
        if ("template" in source) {
          if (!growth(orgId)) throw noLink();
          const template = await lockTemplate(tx, orgId, source.template);
          snapshot = template.item;
          policyVersion = template.version;
        } else {
          // Lock the source snapshot through creation. Rotating or deleting a link cannot race the final write.
          const [row] = await tx
            .select({ copy: copies })
            .from(copies)
            .innerJoin(agents, and(eq(copies.orgId, agents.orgId), eq(copies.agentId, agents.id)))
            .innerJoin(organizations, eq(copies.orgId, organizations.id))
            .where(
              and(
                eq(copies.tokenHash, sha256(source.token)),
                eq(copies.ref, source.ref),
                gt(copies.expiresAt, new Date()),
                eq(organizations.standing, "active"),
                isNull(organizations.deletionDueAt),
                available(),
              ),
            )
            .for("share", { of: copies });
          if (!row || (row.copy.process && (!growth(orgId) || !growth(row.copy.orgId)))) throw noLink();
          const { name, role, instructions, ref, createdBy, agentId, orgId: author, process, expiresAt } = row.copy;
          try {
            await manage(createdBy, author, agentId, tx);
          } catch (error) {
            if (error instanceof ForbiddenError || error instanceof NotFoundError) throw noLink();
            throw error;
          }
          if (hasLearnedSection(instructions) || expiresAt.getTime() <= Date.now()) throw noLink();
          snapshot = {
            name,
            role,
            instructions,
            ref,
            expiresAt: expiresAt.getTime(),
            ...(process ? { process: Process.parse(process) } : {}),
          };
        }
        return installReviewed(deps, tx, userId, orgId, snapshot, decision, policyVersion);
      });
      if (receipt.state === "created") await publishAgentsChanged(deps.adapters.pubsub, orgId);
      return c.json(receipt, 200);
    },
  );
  addReviewInbox(app, deps);
  return app;
}
