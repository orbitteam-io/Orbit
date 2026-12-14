import { expect, test } from "bun:test";
import { eq, schema, sql } from "@cyryx-orbit/db";
import { createTestDatabase } from "@cyryx-orbit/db/testing";
import { recordProcessVitals } from "@cyryx-orbit/engine";
import { CHANNEL_EXPIRY_BATCH, scrubExpiredChannelText } from "../src/channel-expiry";
import { runChannelExpiry, WORKER_INTERVALS_MS } from "../src/workers";

test("a bounded owner sweep erases the oldest private envelope only and preserves retry metadata", async () => {
  const { db, close } = await createTestDatabase();
  try {
    const orgId = crypto.randomUUID(),
      otherOrg = crypto.randomUUID();
    await db.insert(schema.organizations).values([
      { id: orgId, name: "One" },
      { id: otherOrg, name: "Two" },
    ]);
    const now = new Date();
    const owner = { orgId, userId: "former-member" };
    const receipt = { kind: "receipt", thread: "thread-ref" };
    const due = {
      ...receipt,
      review: { status: "prepared", expiresAt: now.toISOString(), sealed: { ciphertext: "sealed-message-and-draft" } },
    };
    const first = { ...receipt, review: { ...due.review, expiresAt: new Date(now.getTime() - 1000).toISOString() } };
    const row = { orgId, area: "meetings", ownerId: owner.userId, key: "receipt.first", data: first };
    await db
      .insert(schema.orbitRecords)
      .values([
        row,
        { ...row, key: "receipt.second", data: due },
        { ...row, key: "receipt.other", ownerId: "other-member" },
        { ...row, orgId: otherOrg },
        { ...row, area: "other" },
        { ...row, key: "receipt.unrelated", data: { ...first, kind: "other" } },
        { ...row, key: "unrelated" },
        { ...row, key: "receipt.metadata", data: receipt },
      ]);
    await expect(scrubExpiredChannelText(db, { batch: 0 })).rejects.toThrow(RangeError);
    await expect(scrubExpiredChannelText(db, { batch: CHANNEL_EXPIRY_BATCH + 1 })).rejects.toThrow(RangeError);
    expect(await scrubExpiredChannelText(db, { now, owner, batch: 1 })).toBe(1);
    const [oldest] = await db.select().from(schema.orbitRecords).where(eq(schema.orbitRecords.version, 2));
    expect(oldest).toMatchObject({ orgId, area: row.area, key: row.key, ownerId: owner.userId });
    expect(oldest?.data).toEqual(receipt);
    expect(await scrubExpiredChannelText(db, { now, owner })).toBe(1);
    expect(await scrubExpiredChannelText(db, { now, owner })).toBe(0);
    const unchanged = await db.select().from(schema.orbitRecords).where(eq(schema.orbitRecords.version, 1));
    expect(unchanged).toHaveLength(6);
    expect(unchanged.find((r) => r.orgId === otherOrg)?.data).toEqual(first);
    expect(unchanged.find((r) => r.ownerId === "other-member")?.data).toEqual(first);
    // The global sweep must leave other areas, unrelated keys, unrelated kinds and metadata-only rows intact too.
    expect(await runChannelExpiry({ db, role: "all" }, now)).toBe(2);
    expect(await scrubExpiredChannelText(db, { now })).toBe(0);
    expect(await db.select().from(schema.orbitRecords).where(eq(schema.orbitRecords.version, 2))).toHaveLength(4);
  } finally {
    await close();
  }
});

test("periodic cleanup runs for inactive owners without intake, skips missing migrations and respects worker leases", async () => {
  const { db, close } = await createTestDatabase();
  try {
    const orgId = crypto.randomUUID(),
      otherOrg = crypto.randomUUID();
    await db.insert(schema.organizations).values([
      { id: orgId, name: "First" },
      { id: otherOrg, name: "Last" },
    ]);
    const now = new Date(),
      later = new Date(now.getTime() + WORKER_INTERVALS_MS.channelExpiry);
    const receipt = { kind: "receipt", thread: "private-ref" };
    const makeData = (expiresAt: Date, status: string) => ({
      ...receipt,
      review: { expiresAt: expiresAt.toISOString(), status, sealed: { ciphertext: "sealed-content" } },
    });
    const row = { orgId, area: "meetings", ownerId: "inactive", key: "receipt.event" };
    const fresh = makeData(later, "prepared");
    await db.insert(schema.orbitRecords).values([
      { ...row, data: makeData(now, "approved") },
      { ...row, orgId: otherOrg, data: fresh },
    ]);
    const claims = () => db.select().from(schema.serverTasks).where(eq(schema.serverTasks.name, "sweep:channelExpiry"));
    // Empty search path simulates an older installation without dropping any real tables.
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local search_path=pg_catalog`);
      expect(await runChannelExpiry({ db: tx, role: "all" }, now)).toBe(0);
    });
    await recordProcessVitals(db, {
      id: crypto.randomUUID(),
      role: "worker",
      version: "test",
      startedAt: now,
      seenAt: now,
      rssBytes: 1,
      heapUsedBytes: 1,
      heapTotalBytes: 2,
    });
    expect(await runChannelExpiry({ db, role: "all" }, now)).toBe(0);
    expect(await claims()).toHaveLength(0);
    const run = (at: Date) => runChannelExpiry({ db, role: "worker" }, at);
    expect((await Promise.all([run(now), run(now)])).sort()).toEqual([0, 1]);
    expect(await claims()).toHaveLength(1);
    const rows = await db.select().from(schema.orbitRecords);
    expect(rows.find((r) => r.orgId === otherOrg)).toMatchObject({ version: 1, data: fresh });
    expect(rows.find((r) => r.orgId === orgId)?.data).toEqual(receipt);
    await db.insert(schema.orbitRecords).values({ ...row, key: "receipt.late", data: makeData(now, "new") });
    expect(await run(new Date(now.getTime() + 1000))).toBe(0);
    expect(await run(later)).toBe(2);
    expect(await run(new Date(later.getTime() + WORKER_INTERVALS_MS.channelExpiry))).toBe(0);
    const clean = await db.select().from(schema.orbitRecords);
    expect(clean).toHaveLength(3);
    for (const item of clean) {
      expect(item.version).toBe(2);
      expect(item.data).toEqual(receipt);
    }
  } finally {
    await close();
  }
});
