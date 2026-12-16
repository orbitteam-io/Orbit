import { expect, test } from "bun:test";
import { schema } from "@cyryx-orbit/db";
import { createTestDatabase } from "@cyryx-orbit/db/testing";
import { listEarlyAccess, signupAdmission } from "../src";

test("historical member links are read-only and never control public signup or private membership", async () => {
  const { db, close } = await createTestDatabase();
  try {
    const now = new Date("2026-12-01T12:00:00Z");
    const owner = "historical-owner";
    await db.insert(schema.users).values({ id: owner, name: "Ana", email: "ana@acme.test", emailVerified: true });
    const [org] = await db.insert(schema.organizations).values({ name: "Private" }).returning();
    if (!org) throw new Error("Missing workspace");
    await db.insert(schema.organizationMembers).values({ orgId: org.id, userId: owner, role: "owner" });
    const entries = [
      { email: "valid@acme.test", expiresAt: new Date("2026-12-02") },
      { email: "expired@acme.test", expiresAt: now },
      { email: "revoked@acme.test", expiresAt: new Date("2026-12-02"), revokedAt: now },
    ];
    await db
      .insert(schema.earlyAccessInvitations)
      .values(entries.map((row) => ({ ...row, sentAt: now, invitedByUserId: owner })));
    const before = await listEarlyAccess(db, { limit: 10 }, now);
    expect(before.counts).toMatchObject({ sent: 1, expired: 1, revoked: 1 });
    for (const email of [...entries.map((row) => row.email), "new@acme.test"]) {
      expect(await signupAdmission(db, email, { allowSignup: true, ownerByLink: false }, { now })).toBe("open");
      expect(await signupAdmission(db, email, { allowSignup: false, ownerByLink: false }, { now })).toBeNull();
    }
    expect(await listEarlyAccess(db, { limit: 10 }, now)).toEqual(before);
    expect(await db.select().from(schema.organizationMembers)).toMatchObject([{ userId: owner }]);
    expect(await db.select().from(schema.outbox)).toEqual([]);
  } finally {
    await close();
  }
});
