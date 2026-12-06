import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type Database, eq, schema } from "@cyryx-orbit/db";
import { createTestDatabase } from "@cyryx-orbit/db/testing";
import {
  carryFounding,
  changeFounding,
  FOUNDING_MAX,
  ForbiddenError,
  foundingCounts,
  foundingOf,
  inviteEarlyAccess,
  listFounding,
  listMembers,
  requireFoundingGranter,
  setShowFoundingBadge,
  ValidationError,
  waitlistNext,
} from "../src";

const { waitlistEntries, users, organizations, organizationMembers, auditLog } = schema;

let db: Database;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await createTestDatabase());
});
afterEach(() => close());

const day = (n: number) => new Date(Date.UTC(2026, 0, n));
const T = new Date("2026-12-05T12:00:00.000Z");

async function account(email: string, createdAt = day(1)) {
  const id = `user_${crypto.randomUUID().slice(0, 8)}`;
  await db.insert(users).values({ id, name: email.split("@")[0] ?? "x", email, createdAt });
  return id;
}

async function waiting(...emails: string[]) {
  await db
    .insert(waitlistEntries)
    .values(emails.map((email, i) => ({ email, createdAt: day(i + 1), confirmedAt: day(i + 1) })));
}

describe("invite order", () => {
  test("Founding Orbis go first, then everyone else by sign-up date", async () => {
    await waiting("a@acme.com", "b@acme.com", "c@acme.com", "d@acme.com", "e@acme.com");
    await changeFounding(db, "grant", ["D@acme.com", "b@acme.com"], null, T);
    expect((await waitlistNext(db, 10)).map((e) => [e.email, e.founding])).toEqual([
      ["b@acme.com", true],
      ["d@acme.com", true],
      ["a@acme.com", false],
      ["c@acme.com", false],
      ["e@acme.com", false],
    ]);
  });

  test("pages read on across the Founding Orbis and the rest, never repeating or skipping", async () => {
    await waiting("a@acme.com", "b@acme.com", "c@acme.com", "d@acme.com", "e@acme.com");
    await changeFounding(db, "grant", ["e@acme.com", "c@acme.com"], null, T);
    // The limit is also the size of each read, so a limit of 1 and 2 walks every boundary.
    expect((await waitlistNext(db, 1)).map((e) => e.email)).toEqual(["c@acme.com"]);
    expect((await waitlistNext(db, 3)).map((e) => e.email)).toEqual(["c@acme.com", "e@acme.com", "a@acme.com"]);
    const page = await listFounding(db, { limit: 2 });
    expect(page.entries.map((e) => e.email)).toEqual(["c@acme.com", "e@acme.com"]);
    const next = await listFounding(db, { limit: 2, cursor: page.nextCursor });
    expect(next.entries.map((e) => e.email)).toEqual(["a@acme.com", "b@acme.com"]);
    const last = await listFounding(db, { limit: 2, cursor: next.nextCursor });
    expect(last.entries.map((e) => e.email)).toEqual(["d@acme.com"]);
    expect(last.nextCursor).toBeNull();
  });

  test("founding only: the filter keeps the Founding Orbis alone, in the same order", async () => {
    await waiting("a@acme.com", "b@acme.com", "c@acme.com");
    await changeFounding(db, "grant", ["c@acme.com", "a@acme.com"], null, T);
    expect((await waitlistNext(db, 10, { foundingOnly: true })).map((e) => e.email)).toEqual([
      "a@acme.com",
      "c@acme.com",
    ]);
    expect((await listFounding(db, { only: true })).entries.map((e) => e.email)).toEqual(["a@acme.com", "c@acme.com"]);
  });

  test("an invited Founding Orbi leaves the line like anyone", async () => {
    await waiting("a@acme.com", "b@acme.com");
    await changeFounding(db, "grant", ["b@acme.com"], null, T);
    await inviteEarlyAccess(db, { emails: ["b@acme.com"], resend: true, publicUrl: "https://app.test" });
    expect((await waitlistNext(db, 10)).map((e) => e.email)).toEqual(["a@acme.com"]);
    expect(await foundingCounts(db)).toEqual({ total: 1, waiting: 0 });
  });
});

describe("marking", () => {
  test("a grant marks the account and the entry, with who and when; an unknown address joins the line", async () => {
    const owner = await account("owner@acme.com");
    const ana = await account("ana@acme.com");
    await db.insert(waitlistEntries).values({ email: "ana@acme.com", createdAt: day(3) });
    const result = await changeFounding(db, "grant", ["ana@acme.com", "new@acme.com", "not an address"], owner, T);
    expect(result).toMatchObject({ changed: 2, unchanged: 0, added: 1, accounts: 1, invalid: [2] });
    const [user] = await db.select().from(users).where(eq(users.id, ana));
    expect([user?.foundingAt, user?.foundingByUserId]).toEqual([T, owner]);
    const entries = await db.select().from(waitlistEntries);
    for (const e of entries) {
      expect([e.foundingAt, e.foundingByUserId]).toEqual([T, owner]);
      // Vouched for by whoever marked it: confirmed, so it can be invited.
      expect(e.confirmedAt).not.toBeNull();
    }
    expect(entries.find((e) => e.email === "new@acme.com")?.source).toBe("import");
    expect((await foundingOf(db, ana)).founding).toBe(true);
  });

  test("repeating changes nothing, and a revoke clears both marks and keeps the entry", async () => {
    const ana = await account("ana@acme.com");
    await changeFounding(db, "grant", ["ana@acme.com"], null, T);
    expect(await changeFounding(db, "grant", ["ana@acme.com"], null, T)).toMatchObject({ changed: 0, unchanged: 1 });
    expect(await changeFounding(db, "revoke", ["ana@acme.com", "ana@acme.com"], null, T)).toMatchObject({
      changed: 1,
      accounts: 1,
    });
    expect((await foundingOf(db, ana)).founding).toBe(false);
    const [entry] = await db.select().from(waitlistEntries);
    expect([entry?.email, entry?.foundingAt]).toEqual(["ana@acme.com", null]);
  });

  test("existing accounts are unaffected: not founding, badge shown by default", async () => {
    const ana = await account("ana@acme.com");
    expect(await foundingOf(db, ana)).toEqual({ founding: false, showFoundingBadge: true });
  });

  test("an account made later carries over its entry's mark", async () => {
    const owner = await account("owner@acme.com");
    await changeFounding(db, "grant", ["late@acme.com"], owner, T);
    const late = await account("late@acme.com");
    await carryFounding(db, late, "Late@acme.com");
    const [user] = await db.select().from(users).where(eq(users.id, late));
    expect([user?.foundingAt, user?.foundingByUserId]).toEqual([T, owner]);
    const other = await account("other@acme.com");
    await carryFounding(db, other, "other@acme.com");
    expect((await foundingOf(db, other)).founding).toBe(false);
  });

  test(`at most ${FOUNDING_MAX} addresses a call`, async () => {
    const many = Array.from({ length: FOUNDING_MAX + 1 }, (_, i) => `p${i}@acme.com`);
    expect(changeFounding(db, "grant", many, null, T)).rejects.toBeInstanceOf(ValidationError);
  });

  test("every workspace the account is in records who did it", async () => {
    const owner = await account("owner@acme.com");
    const ana = await account("ana@acme.com");
    const [org] = await db.insert(organizations).values({ name: "Acme" }).returning();
    await db.insert(organizationMembers).values({ orgId: org?.id ?? "", userId: ana, role: "member" });
    await changeFounding(db, "grant", ["ana@acme.com"], owner, T);
    await changeFounding(db, "revoke", ["ana@acme.com"], owner, T);
    const rows = await db.select().from(auditLog).where(eq(auditLog.targetId, ana));
    expect(rows.map((r) => [r.orgId, r.actorType, r.actorId, r.action])).toEqual([
      [org?.id ?? null, "person", owner, "founding_orbis.granted"],
      [org?.id ?? null, "person", owner, "founding_orbis.revoked"],
    ]);
  });
});

describe("who may grant", () => {
  test("only the installation's owner; a workspace owner or anyone else is refused", async () => {
    const first = await account("first@acme.com", day(1));
    const other = await account("other@acme.com", day(2));
    const [org] = await db.insert(organizations).values({ name: "Acme" }).returning();
    await db.insert(organizationMembers).values({ orgId: org?.id ?? "", userId: other, role: "owner" });
    await requireFoundingGranter(db, first);
    expect(requireFoundingGranter(db, other)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("the badge", () => {
  test("members see it only when the person is one and keeps it shown", async () => {
    const ana = await account("ana@acme.com");
    const bia = await account("bia@acme.com");
    const [org] = await db.insert(organizations).values({ name: "Acme" }).returning();
    const orgId = org?.id ?? "";
    await db.insert(organizationMembers).values([
      { orgId, userId: ana, role: "owner" },
      { orgId, userId: bia, role: "member" },
    ]);
    await changeFounding(db, "grant", ["ana@acme.com"], null, T);
    const shown = async () => Object.fromEntries((await listMembers(db, orgId)).map((m) => [m.userId, m.founding]));
    expect(await shown()).toEqual({ [ana]: true, [bia]: false });
    await setShowFoundingBadge(db, undefined, ana, false);
    expect(await shown()).toEqual({ [ana]: false, [bia]: false });
    expect(await foundingOf(db, ana)).toEqual({ founding: true, showFoundingBadge: false });
  });
});
