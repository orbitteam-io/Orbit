import { and, type Executor, eq, schema } from "@cyryx-orbit/db";
import {
  calendarRange,
  can,
  closedRefusal,
  ForbiddenError,
  getMembership,
  NotFoundError,
  recordAudit,
  requirePermission,
  TooManyError,
  workRefusal,
} from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, body, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";
import { syncTestEvent } from "./dining-calendar";
import {
  beginDining,
  type DiningLedger,
  emptyLedger,
  holdDining,
  pacificTime,
  releaseDining,
  searchDining,
  verifyDining,
  visibleDining,
} from "./dining-engine";
import {
  type DiningProvider,
  emptySandbox,
  importSimulation,
  type SandboxState,
  sandboxProvider,
} from "./dining-provider";
import { pilotEnabled } from "./master-flags";

const path = "/organizations/{orgId}/master/dining";
const base = { tags: ["Dining simulator"], security };
const query = z
  .object({
    city: z.string().trim().min(1).max(80),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    party: z.number().int().min(1).max(12),
    occasion: z.enum(["birthday", "anniversary", "none"]),
    maxPrice: z.number().int().min(1).max(4),
    accessible: z.boolean(),
    patio: z.boolean(),
    checkCalendar: z.boolean(),
  })
  .strict();
const original = z.object({ id: z.uuid(), version: z.number().int().positive() }).strict();
const slot = { searchId: z.uuid(), slotId: z.uuid(), simulateTimeout: z.boolean() };
const selection = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("book"), ...slot }).strict(),
  z.object({ operation: z.literal("change"), ...slot, original }).strict(),
  z.object({ operation: z.literal("cancel"), original, simulateTimeout: z.boolean() }).strict(),
]);
const approval = z
  .object({
    actionId: z.uuid(),
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    click: z.literal("CONFIRM"),
    termsAccepted: z.literal(true),
  })
  .strict();
const action = z.object({ actionId: z.uuid() }).strict();
const conditions = z.enum(["standard", "deposit", "card", "login", "enquiry"]);
const offer = z
  .object({
    provider: z.literal("orbit-simulator"),
    branchId: z.string(),
    name: z.string(),
    address: z.string(),
    zone: z.string(),
    date: z.string(),
    time: z.string(),
    at: z.number(),
    party: z.number(),
    occasion: query.shape.occasion,
    patio: z.boolean(),
    accessible: z.boolean(),
    busy: z.boolean().nullable(),
    dueCents: z.number(),
    guaranteeCents: z.number(),
    penaltyCents: z.number(),
    currency: z.literal("USD"),
    conditions,
    cancelBefore: z.number(),
    policy: z.string(),
  })
  .openapi("DiningOffer");
const pending = action.extend({ bookingId: z.uuid(), operation: z.enum(["book", "change", "cancel"]), offer });
const receipt = z
  .object({
    id: z.uuid(),
    protocol: z.uuid(),
    code: z.string(),
    offer,
    state: z.enum(["confirmed", "cancelled"]),
    version: z.number(),
    verifiedAt: z.number(),
    calendarVersion: z.number().optional(),
  })
  .openapi("DiningReceipt");
const state = z
  .object({
    writes: z.boolean(),
    review: pending
      .extend({ version: z.number(), hash: z.string(), expiresAt: z.number(), simulateTimeout: z.boolean() })
      .nullable(),
    pending: pending.nullable(),
    receipts: z.array(receipt),
  })
  .openapi("DiningState");
const results = z.object({
  id: z.uuid(),
  provider: z.literal("orbit-simulator"),
  checkedAt: z.number(),
  expiresAt: z.number(),
  zone: z.string(),
  query,
  venues: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      branch: z.string(),
      address: z.string(),
      cuisine: z.string(),
      price: z.number(),
      miles: z.number(),
      rating: z.number(),
      reviews: z.number(),
      coords: z.array(z.number()),
      status: z.string(),
      open: z.boolean(),
      accessible: z.boolean(),
      patio: z.boolean(),
      slots: z.array(
        z.object({ id: z.uuid(), at: z.number(), time: z.string(), conditions, busy: z.boolean().nullable() }),
      ),
    }),
  ),
});
const responses = { 200: json(state), ...errors };
const { orbitRecords: records } = schema;

export function diningRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  const middleware = "/organizations/:orgId/master/dining/*";
  app.use(middleware, requireSession(deps.auth));
  app.use(middleware, async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    const budget = await deps.adapters.rateLimiter.consume(`dining:${c.get("user").id}`, {
      limit: 120,
      windowMs: 60_000,
    });
    if (!budget.allowed) throw new TooManyError("Too many simulation requests");
    await next();
  });
  function session(orgId: string, userId: string) {
    const scope = { orgId, userId };
    const key = { orgId, area: "dining", ownerId: userId, key: `simulator:${userId}` };
    const match = and(
      eq(records.orgId, orgId),
      eq(records.area, key.area),
      eq(records.ownerId, userId),
      eq(records.key, key.key),
    );
    const writes = (member: Awaited<ReturnType<typeof getMembership>>) =>
      !!member &&
      pilotEnabled(deps.config, "dining-write") &&
      can(member, "approve_actions") &&
      !workRefusal(member.standing);
    const current = async () => {
      const member = await requirePermission(deps.db, userId, orgId, "read");
      const [row] = await deps.db.select().from(records).where(match);
      return visibleDining(row ? (row.data as DiningLedger) : emptyLedger(), writes(member));
    };
    // Scope the mutex by both workspace and authenticated guest. A second tab cannot race an
    // approval, reuse a discarded search, or submit via a different provider while uncertain.
    const mutate = <T>(
      needsWrite: boolean,
      update: (
        ledger: DiningLedger,
        now: number,
        tx: Executor,
        provider: DiningProvider,
      ) => { event?: string; value: T } | Promise<{ event?: string; value: T }>,
    ) =>
      deps.db.transaction(async (tx) => {
        await requirePermission(tx, userId, orgId, "read");
        // Lock the synthetic inventory before taking a personal ledger lock. This makes two
        // people contending for the same table serialize even on separate app processes.
        const pool = { orgId, area: "dining-provider", key: "sf-v1", ownerId: "orbit-simulator" };
        const inventoryMatch = and(
          eq(records.orgId, orgId),
          eq(records.area, pool.area),
          eq(records.key, pool.key),
          eq(records.ownerId, pool.ownerId),
        );
        const [created] = await tx
          .insert(records)
          .values({ ...pool, data: emptySandbox() })
          .onConflictDoNothing()
          .returning({ key: records.key });
        const [inventory] = await tx.select().from(records).where(inventoryMatch).for("update");
        if (!inventory) throw new NotFoundError();
        const providerState = inventory.data as SandboxState;
        if (created) {
          const projectedAt = Date.now();
          const prior = await tx
            .select({ data: records.data, owner: records.ownerId })
            .from(records)
            .where(and(eq(records.orgId, orgId), eq(records.area, key.area)));
          for (const priorRow of prior)
            importSimulation(
              providerState,
              { orgId, userId: priorRow.owner },
              priorRow.data as DiningLedger,
              projectedAt,
            );
        }
        await tx
          .insert(records)
          .values({ ...key, data: emptyLedger() })
          .onConflictDoNothing();
        const [row] = await tx.select().from(records).where(match).for("update");
        if (!row) throw new NotFoundError();
        const member = await getMembership(tx, userId, orgId);
        if (!member) throw new ForbiddenError();
        const refusal = closedRefusal(member.standing);
        if (refusal) throw refusal;
        const enabled = writes(member);
        if (needsWrite && !enabled) throw new ForbiddenError("Dining simulation is read-only", "dining.read_only");
        const now = Date.now();
        const ledger = row.data as DiningLedger;
        const { event, value } = await update(ledger, now, tx, sandboxProvider(providerState, scope, enabled));
        if (created || event)
          await tx
            .update(records)
            .set({ version: inventory.version + 1, updatedAt: new Date(now), data: providerState })
            .where(inventoryMatch);
        if (event) {
          await tx
            .update(records)
            .set({ version: row.version + 1, updatedAt: new Date(now), data: ledger })
            .where(match);
          await recordAudit(tx, {
            orgId,
            actor: { type: "person", id: userId },
            action: `dining.${event}`,
            target: { type: "dining_simulation", id: null },
            details: { simulated: true },
          });
        }
        return { value, state: visibleDining(ledger, enabled, now) };
      });
    const verify = async (actionId: string) =>
      (
        await mutate(false, (ledger, now, _tx, provider) => {
          const changed = verifyDining(ledger, actionId, now, provider);
          return { value: null, event: changed ? ledger.history.at(-1)?.receipt.state : undefined };
        })
      ).state;
    return { current, mutate, verify, scope };
  }
  app.openapi(
    createRoute({
      ...base,
      method: "get",
      path: `${path}/bookings`,
      summary: "Read my simulation, including any unresolved protocol",
      request: { params: OrgParams },
      responses,
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await session(orgId, c.get("user").id).current(), 200);
    },
  );
  app.openapi(
    createRoute({
      ...base,
      method: "get",
      path: `${path}/bookings/{id}`,
      summary: "Read the last verified revision of my simulated booking",
      request: { params: OrgParams.extend({ id: z.uuid() }) },
      responses: { 200: json(receipt), ...errors },
    }),
    async (c) => {
      const { orgId, id } = c.req.valid("param");
      const latest = await session(orgId, c.get("user").id).current();
      const item = latest.receipts.find((row) => row.id === id);
      if (!item) throw new NotFoundError();
      return c.json(item, 200);
    },
  );
  app.openapi(
    createRoute({
      ...base,
      method: "post",
      path: `${path}/search`,
      summary: "Search simulated inventory using the restaurant's local time",
      request: { params: OrgParams, body: body(query) },
      responses: { 200: json(results), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const userId = c.get("user").id;
      const input = c.req.valid("json");
      // Never retain arbitrary free text, a Lens selection, or calendar event details.
      input.city = ["san francisco", "san francisco, ca", "sao francisco", "sf"].includes(
        input.city.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase(),
      )
        ? "San Francisco"
        : "unsupported";
      let busy: ((at: number) => boolean) | undefined;
      if (input.checkCalendar && input.city === "San Francisco") {
        const target = pacificTime(input.date, input.time);
        const { events } = await calendarRange(
          { db: deps.db, pubsub: deps.adapters.pubsub, publicUrl: deps.config.PUBLIC_URL },
          userId,
          orgId,
          new Date(target - 2 * 3600_000).toISOString(),
          new Date(target + 4 * 3600_000).toISOString(),
        );
        const conflicts = events.filter((e) =>
          e.rsvp.some((r) => r.type === "person" && r.id === userId && r.status !== "declined"),
        );
        busy = (at) => conflicts.some((e) => Date.parse(e.start) < at + 90 * 60_000 && Date.parse(e.end) > at);
      }
      const result = await session(orgId, userId).mutate(false, (ledger, now, _tx, provider) => ({
        value: searchDining(ledger, input, now, busy, provider),
        event: "slots_verified",
      }));
      return c.json(result.value, 200);
    },
  );
  app.openapi(
    createRoute({
      ...base,
      method: "post",
      path: `${path}/holds`,
      summary: "Prepare one short-lived, owner-bound review for booking, change or cancellation",
      request: { params: OrgParams, body: body(selection) },
      responses,
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const s = session(orgId, c.get("user").id);
      const input = c.req.valid("json");
      const result = await s.mutate(true, (ledger, now, _tx, provider) => ({
        value: holdDining(ledger, s.scope, input, now, provider),
        event: "reviewed",
      }));
      return c.json(result.state, 200);
    },
  );
  app.openapi(
    createRoute({
      ...base,
      method: "post",
      path: `${path}/release`,
      summary: "Release only the specified simulation hold",
      request: { params: OrgParams, body: body(action) },
      responses,
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { actionId } = c.req.valid("json");
      const result = await session(orgId, c.get("user").id).mutate(false, (ledger, _now, _tx, provider) => ({
        value: releaseDining(ledger, actionId, provider),
        event: "released",
      }));
      return c.json(result.state, 200);
    },
  );
  app.openapi(
    createRoute({
      ...base,
      method: "post",
      path: `${path}/bookings`,
      summary: "Confirm only the reviewed simulation operation, including the original revision on edits",
      request: { params: OrgParams, body: body(approval) },
      responses,
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const s = session(orgId, c.get("user").id);
      const input = c.req.valid("json");
      const result = await s.mutate(true, (ledger, now, _tx, provider) => {
        const value = beginDining(ledger, s.scope, input, now, provider);
        return { value, event: value.submitted ? (value.verify ? "submitted" : "unknown") : undefined };
      });
      return c.json(result.value.verify ? await s.verify(input.actionId) : result.state, 200);
    },
  );
  app.openapi(
    createRoute({
      ...base,
      method: "post",
      path: `${path}/verify`,
      summary: "Reconcile a simulated protocol even after new commitments are disabled",
      request: { params: OrgParams, body: body(action) },
      responses,
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await session(orgId, c.get("user").id).verify(c.req.valid("json").actionId), 200);
    },
  );
  app.openapi(
    createRoute({
      ...base,
      method: "post",
      path: `${path}/calendar`,
      summary: "Sync a private, invitation-free test event from one verified receipt revision",
      request: {
        params: OrgParams,
        body: body(
          original.extend({
            click: z.enum(["ADD_PRIVATE_TEST_EVENT", "UPDATE_PRIVATE_TEST_EVENT", "REMOVE_PRIVATE_TEST_EVENT"]),
          }),
        ),
      },
      responses,
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const input = c.req.valid("json");
      const s = session(orgId, c.get("user").id);
      const result = await s.mutate(true, async (ledger, _now, tx) => ({
        value: null,
        event: (await syncTestEvent(tx, ledger, s.scope, input)) ? "test_event_synced" : undefined,
      }));
      return c.json(result.state, 200);
    },
  );
  return app;
}
