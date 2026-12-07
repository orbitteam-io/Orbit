import { and, type Executor, eq, inArray, isNull, notInArray, schema } from "@cyryx-orbit/db";
import { caches } from "./cache";

const { agents, agentRepositories, machineAccounts, machines } = schema;

/**
 * A plan signed in on the workspace's own computer in the cloud (ADR 0056 §10) takes its owner's agents there (ADR 0233
 * addendum of 2026-12-07, the cloud as home): each agent of that person that thinks with a plan of the same kind on one
 * of their own computers gets the cloud as its home, on this sign-in, so it answers while that computer is off. The
 * computer it leaves becomes the one chosen for their agents' work (`spill_first`, where its owner lets it help), so a
 * reply still starts there while it is free. Agents with repositories stay where their checkouts are, and an agent
 * pinned to its account keeps it.
 *
 * Returns the agents that moved. Run in the transaction that finishes the sign-in.
 */
export async function followPlanToCloud(
  db: Executor,
  orgId: string,
  machineId: string,
  account: { id: string; kind: string; createdBy: string },
  now = new Date(),
): Promise<string[]> {
  const [home] = await db
    .select({ kind: machines.kind })
    .from(machines)
    .where(and(eq(machines.orgId, orgId), eq(machines.id, machineId), isNull(machines.deletedAt)));
  if (home?.kind !== "managed") return [];
  const own = await db
    .select({ id: machines.id })
    .from(machines)
    .where(
      and(
        eq(machines.orgId, orgId),
        eq(machines.pairedByUserId, account.createdBy),
        eq(machines.kind, "connected"),
        isNull(machines.deletedAt),
      ),
    );
  if (own.length === 0) return [];
  const ownIds = own.map((m) => m.id);
  const sameKind = db
    .select({ id: machineAccounts.id })
    .from(machineAccounts)
    .where(
      and(
        eq(machineAccounts.orgId, orgId),
        inArray(machineAccounts.machineId, ownIds),
        eq(machineAccounts.kind, account.kind),
        eq(machineAccounts.createdBy, account.createdBy),
      ),
    );
  const moving = await db
    .select({ id: agents.id, machineId: agents.machineId })
    .from(agents)
    .where(
      and(
        eq(agents.orgId, orgId),
        eq(agents.ownerUserId, account.createdBy),
        inArray(agents.machineId, ownIds),
        inArray(agents.brainAccountId, sameKind),
        eq(agents.brainAccountPinned, false),
        isNull(agents.archivedAt),
        notInArray(
          agents.id,
          db
            .select({ id: agentRepositories.agentId })
            .from(agentRepositories)
            .where(eq(agentRepositories.orgId, orgId)),
        ),
      ),
    );
  if (moving.length === 0) return [];
  const ids = moving.map((a) => a.id);
  await db
    .update(agents)
    .set({ machineId, brainAccountId: account.id, updatedAt: now })
    .where(and(eq(agents.orgId, orgId), inArray(agents.id, ids)));
  const left = [...new Set(moving.map((a) => a.machineId).filter((id): id is string => Boolean(id)))];
  await db
    .update(machines)
    .set({ spillFirst: true })
    .where(and(eq(machines.orgId, orgId), inArray(machines.id, left), eq(machines.spillOwn, true)));
  for (const id of ids) caches.agents.delete(`${orgId}:${id}`);
  return ids;
}
