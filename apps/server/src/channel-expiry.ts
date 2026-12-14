import { type Database, rowsOf, schema, sql } from "@cyryx-orbit/db";

export const CHANNEL_EXPIRY_BATCH = 4000;
const { orbitRecords: r } = schema;

// A rolling update may still be on the previous schema. Check by name before using any relation
// from the maintenance path, including the worker heartbeat and the sweep claim.
export async function hasChannelExpiryTables(db: Database) {
  const result = await db.execute(sql`select (
  to_regclass('orbit_records') is not null and
  to_regclass('server_tasks') is not null and
  to_regclass('server_processes') is not null
 ) as ready`);
  return rowsOf<{ ready: boolean }>(result)[0]?.ready === true;
}

/** Erase the sealed message, draft and approval challenge together. Keep retry tombstones and
 * unrelated records untouched. All expiry stamps are written in canonical UTC ISO format. */
export async function scrubExpiredChannelText(
  db: Database,
  options: {
    now?: Date;
    batch?: number;
    owner?: { orgId: string; userId: string };
  } = {},
): Promise<number> {
  const { now = new Date(), batch = CHANNEL_EXPIRY_BATCH, owner } = options;
  if (!Number.isSafeInteger(batch) || batch < 1 || batch > CHANNEL_EXPIRY_BATCH)
    throw new RangeError("Invalid channel cleanup batch");
  const target = owner ? sql`and c.org_id=${owner.orgId} and c.owner_id=${owner.userId}` : sql``;
  const result = await db.execute(sql`
  with due as materialized (
   select c.org_id, c.area, c.key from ${r} c
   where c.area='meetings' and c.key like 'receipt.%' and c.data->>'kind'='receipt'
     and c.data->'review'->>'expiresAt' <= ${now.toISOString()} ${target}
   order by c.data->'review'->>'expiresAt', c.org_id, c.key
   limit ${batch} for update of c skip locked
  ), scrubbed as (
    update ${r} c set data=c.data-'review',version=c.version+1,updated_at=${now.toISOString()}::timestamptz
     from due d where (c.org_id,c.area,c.key)=(d.org_id,d.area,d.key)
     returning 1
  ) select count(*)::int as count from scrubbed
 `);
  return Number(rowsOf<{ count: number }>(result)[0]?.count ?? 0);
}
