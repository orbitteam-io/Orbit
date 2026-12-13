import { and, type Database, eq, schema, sql, type Transaction } from "@cyryx-orbit/db";
import { ConflictError, ForbiddenError, ValidationError } from "./errors";

const { orbitRecords: records, agentRuns: r, usageRecords: u } = schema;
const area = "stretch-budget";
export type ReleaseStretch = (tx?: Transaction) => Promise<void>;
type Ledger = { held: number; active: Record<string, number> };

/** Reserve before dispatch. Count every participating agent's recorded usage, including activity before
 * this limit was enabled. Holding the aggregate row serializes sibling reservations across processes.
 * No automatic reclaim after a crash: a live provider request could already be billable. */
export async function reserveStretch(
  db: Database,
  limit: number | undefined,
  call: {
    orgId: string;
    agentId?: string | null;
    runId?: string | null;
    personId?: string | null;
  },
  amount: number,
): Promise<ReleaseStretch | undefined> {
  const { orgId, runId, agentId } = call;
  if (limit === undefined || !runId) return;
  if (!Number.isSafeInteger(limit) || limit < 0 || !Number.isSafeInteger(amount) || amount <= 0)
    throw new ValidationError("A priced call is required for this task budget", "stretch.unpriced");
  const id = crypto.randomUUID();
  const key = await db.transaction(async (tx) => {
    const [run] = await tx
      .select({ agent: r.agentId, stretch: r.stretchId, trigger: r.triggerMessageId, status: r.status })
      .from(r)
      .where(and(eq(r.orgId, orgId), eq(r.id, runId)))
      .for("share");
    if (!run || !agentId || run.agent !== agentId) throw new ForbiddenError();
    if (run.status !== "running") throw new ConflictError("The run is no longer active", "stretch.inactive");
    const key = run.stretch ?? run.trigger;
    const match = and(eq(records.orgId, orgId), eq(records.area, area), eq(records.key, key));
    // One statement acquires or creates the lock. A concurrent last settlement may delete
    // the aggregate, so a separate conflict-ignore and SELECT would lose the row.
    const [current] = await tx
      .insert(records)
      .values({ orgId, area, key, ownerId: call.personId ?? agentId, data: { held: 0, active: {} } })
      .onConflictDoUpdate({ target: [records.orgId, records.area, records.key], set: { updatedAt: new Date() } })
      .returning({ data: records.data, version: records.version });
    if (!current) throw new ConflictError("Task changed", "stretch.changed");
    const ledger = current.data as Ledger;
    const [spent] = await tx
      .select({ amount: sql<string>`coalesce(sum(${u.costNanoUsd}),0)` })
      .from(u)
      .innerJoin(r, and(eq(r.id, u.runId), eq(r.orgId, u.orgId)))
      .where(
        and(eq(u.orgId, orgId), eq(u.billedTo, "org"), sql`coalesce(${r.stretchId},${r.triggerMessageId})=${key}`),
      );
    if (!spent || ledger.held + amount > limit - Number(spent.amount)) {
      throw new ConflictError("This task has insufficient budget including pending calls", "stretch.limit");
    }
    ledger.active[id] = amount;
    ledger.held += amount;
    await tx
      .update(records)
      .set({ data: ledger, updatedAt: new Date(), version: current.version + 1 })
      .where(match);
    return key;
  });
  // Use the usage transaction so siblings see either the hold or the recorded spend, never both.
  const release = async (tx: Transaction) => {
    const match = and(eq(records.orgId, orgId), eq(records.area, area), eq(records.key, key));
    const [current] = await tx.select().from(records).where(match).for("update");
    if (!current) return;
    const ledger = current.data as Ledger;
    const reserved = ledger.active[id];
    if (reserved === undefined) return;
    delete ledger.active[id];
    ledger.held -= reserved;
    if (ledger.held === 0) await tx.delete(records).where(match);
    else
      await tx
        .update(records)
        .set({ data: ledger, updatedAt: new Date(), version: current.version + 1 })
        .where(match);
  };
  return (tx) => (tx ? release(tx) : db.transaction(release));
}
