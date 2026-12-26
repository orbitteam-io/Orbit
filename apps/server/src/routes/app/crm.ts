import { and, eq, inArray, isNull, schema } from "@cyryx-orbit/db";
import { ConflictError, requireChangePermission, requirePermission, ValidationError } from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, body, createAppRouter, errors, json, OrgParams, security } from "./context";

const contact = z
  .object({
    id: z.uuid(),
    version: z.number().int().min(0).max(2147483646),
    name: z.string().trim().min(1).max(160),
    status: z.enum(["lead", "active", "closed"]),
    tags: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(48)
          .regex(/^[^,]+$/),
      )
      .max(24),
    plan: z.string().trim().max(100),
    payment: z.enum(["pending", "paid", "overdue"]),
    agentIds: z.array(z.uuid()).min(1).max(50),
  })
  .strict();

const route = { path: "/organizations/{orgId}/crm", tags: ["CRM"], security };
const { crmContacts: contacts, agents, auditLog } = schema;
const view = ({ orgId: _, ...row }: typeof contacts.$inferSelect) => row;

export function registerCrm(app: ReturnType<typeof createAppRouter>, { db }: AppDeps) {
  app.openapi(
    createRoute({
      ...route,
      method: "get",
      summary: "Shared customer records for owners and administrators",
      request: { params: OrgParams },
      responses: { 200: json(z.array(contact)), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      await requirePermission(db, c.get("user").id, orgId, "administrator");
      c.header("Cache-Control", "private, no-store");
      return c.json(
        (await db.select().from(contacts).where(eq(contacts.orgId, orgId)).orderBy(contacts.name, contacts.id)).map(
          view,
        ),
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      ...route,
      method: "put",
      summary: "Save a customer revision and audit the changed fields",
      request: { params: OrgParams, body: body(contact) },
      responses: { 200: json(contact), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const actorId = c.get("user").id;
      const { id, version, ...fields } = c.req.valid("json");
      await requireChangePermission(db, actorId, orgId, "administrator");
      const result = await db.transaction(async (tx) => {
        const valid = await tx
          .select({ id: agents.id })
          .from(agents)
          .where(
            and(
              eq(agents.orgId, orgId),
              inArray(agents.id, fields.agentIds),
              isNull(agents.archivedAt),
              isNull(agents.deletedAt),
            ),
          )
          .for("share");
        if (valid.length !== fields.agentIds.length)
          throw new ValidationError("Choose active agents from this workspace");
        const key = and(eq(contacts.orgId, orgId), eq(contacts.id, id));
        const [old] = await tx.select().from(contacts).where(key).for("update");
        const changed = (Object.keys(fields) as (keyof typeof fields)[]).filter(
          (k) => !old || JSON.stringify(fields[k]) !== JSON.stringify(old[k]),
        );
        if (old && !changed.length && (old.version === version || old.version === version + 1)) return view(old);
        if ((old?.version ?? 0) !== version) throw new ConflictError("Refresh the customer record", "version_conflict");
        const row = { ...fields, id, version: version + 1 };
        if (old) await tx.update(contacts).set(row).where(key);
        else {
          const inserted = await tx
            .insert(contacts)
            .values({ ...row, orgId })
            .onConflictDoNothing()
            .returning({ id: contacts.id });
          if (!inserted.length) throw new ConflictError("Refresh the customer record", "version_conflict");
        }
        await tx.insert(auditLog).values({
          orgId,
          actorId,
          actorType: "person",
          action: old ? "crm.updated" : "crm.created",
          targetType: "crm_contact",
          targetId: id,
          details: { version: row.version, changed },
        });
        return row;
      });
      c.header("Cache-Control", "private, no-store");
      return c.json(result, 200);
    },
  );
}
