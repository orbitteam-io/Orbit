import { afterEach, beforeEach, expect, test } from "bun:test";
import { and, eq, schema } from "@cyryx-orbit/db";
import {
  changeMemberRole,
  enableCaches,
  getMembership,
  LAST_SEEN_EVERY_MS,
  setUserBlocked,
  touchLastSeen,
} from "../src";
import { addMember, addUser, type Fixture, setup } from "./fixtures";

let f: Fixture;
beforeEach(async () => {
  f = await setup();
  enableCaches();
});
afterEach(async () => {
  enableCaches(false);
  await f.close();
});

const roleOf = async (userId: string) => (await getMembership(f.db, userId, f.org.id))?.role ?? null;
const writeRole = (userId: string, role: "owner" | "member") =>
  f.db
    .update(schema.organizationMembers)
    .set({ role })
    .where(and(eq(schema.organizationMembers.orgId, f.org.id), eq(schema.organizationMembers.userId, userId)));

test("a cached membership follows a role change and a block at once", async () => {
  const bianca = await addMember(f.db, f.org.id, "member", "bianca");
  expect(await roleOf(bianca.id)).toBe("member");

  await changeMemberRole(f.db, f.owner.id, f.org.id, bianca.id, "owner");
  expect(await roleOf(bianca.id)).toBe("owner");
  // Cached: a write that skips the engine's writers goes unseen until the entry expires.
  await writeRole(bianca.id, "member");
  expect(await roleOf(bianca.id)).toBe("owner");

  await setUserBlocked({ db: f.db, pubsub: f.pubsub }, bianca.id, { blocked: true, reason: null });
  expect(await roleOf(bianca.id)).toBeNull();
});

test("no membership is never kept: someone who just joined is let in at once", async () => {
  const cosmo = await addUser(f.db, "cosmo");
  expect(await roleOf(cosmo.id)).toBeNull();
  await f.db.insert(schema.organizationMembers).values({ orgId: f.org.id, userId: cosmo.id, role: "member" });
  expect(await roleOf(cosmo.id)).toBe("member");
});

test("a read inside a transaction that rolls back is not kept", async () => {
  const cosmo = await addUser(f.db, "cosmo");
  await f.db
    .transaction(async (tx) => {
      await tx.insert(schema.organizationMembers).values({ orgId: f.org.id, userId: cosmo.id, role: "member" });
      expect((await getMembership(tx, cosmo.id, f.org.id))?.role).toBe("member");
      tx.rollback();
    })
    .catch(() => {});
  expect(await roleOf(cosmo.id)).toBeNull();
});

test("a person's last seen is written at most every LAST_SEEN_EVERY_MS per workspace", async () => {
  const bianca = await addMember(f.db, f.org.id, "member", "bianca");
  const seen = async () =>
    (
      await f.db
        .select({ at: schema.organizationMembers.lastSeenAt })
        .from(schema.organizationMembers)
        .where(and(eq(schema.organizationMembers.orgId, f.org.id), eq(schema.organizationMembers.userId, bianca.id)))
    )[0]?.at ?? null;
  const t0 = new Date("2026-01-01T10:00:00Z");
  await touchLastSeen(f.db, f.org.id, bianca.id, t0);
  expect(await seen()).toEqual(t0);
  // Another socket a minute later: not written again.
  await touchLastSeen(f.db, f.org.id, bianca.id, new Date(t0.getTime() + 60_000));
  expect(await seen()).toEqual(t0);
  const later = new Date(t0.getTime() + LAST_SEEN_EVERY_MS);
  await touchLastSeen(f.db, f.org.id, bianca.id, later);
  expect(await seen()).toEqual(later);
});
