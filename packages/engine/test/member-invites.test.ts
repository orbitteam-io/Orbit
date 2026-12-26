import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type Database, eq, schema } from "@cyryx-orbit/db";
import { createTestDatabase } from "@cyryx-orbit/db/testing";
import {
  ConflictError,
  ForbiddenError,
  inviteAsMember,
  inviteEarlyAccess,
  type MemberInvitePolicy,
  memberInvites,
  revokeEarlyAccess,
  setSignupMode,
  useEarlyAccess,
  ValidationError,
} from "../src";

const { earlyAccessInvitations: invitations, organizations, organizationMembers, users, outbox } = schema;

let db: Database;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await createTestDatabase());
});
afterEach(() => close());

const APP = "https://app.test";
const FIVE: MemberInvitePolicy = { quota: 5, allowSignup: false };
const T0 = new Date("2026-12-01T12:00:00.000Z");
const DAY = 86_400_000;
const at = (ms: number) => new Date(T0.getTime() + ms);

async function account(email: string, opts: { confirmed?: boolean; name?: string } = {}) {
  const id = `user_${crypto.randomUUID().slice(0, 8)}`;
  await db.insert(users).values({
    id,
    name: opts.name ?? email.split("@")[0] ?? "x",
    email,
    emailVerified: opts.confirmed ?? true,
  });
  return id;
}

/** A person who owns a workspace in `standing`. */
async function owner(email: string, standing: "active" | "hold" | "suspended" = "active", name?: string) {
  const userId = await account(email, { name });
  const [org] = await db
    .insert(organizations)
    .values({ name: `${email} org`, standing })
    .returning({ id: organizations.id });
  await db.insert(organizationMembers).values({ orgId: org?.id ?? "", userId, role: "owner" });
  return { userId, orgId: org?.id ?? "" };
}

const send = (userId: string, email: string, now = T0, policy = FIVE) =>
  inviteAsMember(db, { userId, email, publicUrl: APP, policy }, now);

const emailsTo = async (address: string) =>
  (await db.select({ payload: outbox.payload }).from(outbox)).filter((row) =>
    JSON.stringify(row.payload).includes(address),
  );

describe("who may send", () => {
  test("nobody while the server gives none", async () => {
    const { userId } = await owner("ana@acme.com");
    expect((await memberInvites(db, userId, { quota: 0, allowSignup: false })).closed).toBe("off");
    await expect(send(userId, "bo@x.com", T0, { quota: 0, allowSignup: false })).rejects.toThrow(ForbiddenError);
  });

  test("nobody while sign-up is open", async () => {
    const { userId } = await owner("ana@acme.com");
    await setSignupMode(db, "open");
    expect((await memberInvites(db, userId, FIVE)).closed).toBe("open");
    await expect(send(userId, "bo@x.com")).rejects.toThrow(ConflictError);
    expect((await memberInvites(db, userId, { quota: 5, allowSignup: true })).closed).toBe("open");
  });

  test("an owner of an active workspace, with a confirmed address", async () => {
    const { userId } = await owner("ana@acme.com");
    expect(await memberInvites(db, userId, FIVE)).toEqual({ closed: null, quota: 5, left: 5, invites: [] });
  });

  test("not while every workspace of theirs waits for payment, or is held", async () => {
    const held = await owner("ana@acme.com", "hold");
    expect((await memberInvites(db, held.userId, FIVE)).closed).toBe("not_eligible");
    await expect(send(held.userId, "bo@x.com")).rejects.toMatchObject({ code: "invites.not_eligible" });
    // Paid: the billing service lifts the hold.
    await db.update(organizations).set({ standing: "active" }).where(eq(organizations.id, held.orgId));
    expect((await memberInvites(db, held.userId, FIVE)).closed).toBeNull();
  });

  test("not a member who doesn't own the workspace, nor an unconfirmed address", async () => {
    const { orgId } = await owner("ana@acme.com");
    const member = await account("bo@acme.com");
    await db.insert(organizationMembers).values({ orgId, userId: member, role: "member" });
    expect((await memberInvites(db, member, FIVE)).closed).toBe("not_eligible");
    const unconfirmed = await owner("cy@acme.com");
    await db.update(users).set({ emailVerified: false }).where(eq(users.id, unconfirmed.userId));
    expect((await memberInvites(db, unconfirmed.userId, FIVE)).closed).toBe("not_eligible");
  });
});

describe("sending", () => {
  test("emails a sign-up link naming who sent it, and uses one", async () => {
    const { userId } = await owner("ana@acme.com", "active", "Ana Lima");
    expect(await send(userId, "  Bo@X.com ")).toEqual({ outcome: "sent", left: 4 });
    const [row] = await db.select().from(invitations).where(eq(invitations.email, "bo@x.com"));
    expect(row?.invitedByUserId).toBe(userId);
    const [email] = await emailsTo("bo@x.com");
    expect(email?.payload).toMatchObject({ template: { kind: "early_access", invitedBy: "Ana Lima" } });
    const mine = await memberInvites(db, userId, FIVE, T0);
    expect(mine.left).toBe(4);
    expect(mine.invites).toEqual([
      { id: row?.id ?? "", email: "bo@x.com", state: "sent", sentAt: T0, expiresAt: at(14 * DAY) },
    ]);
  });

  test("five at most; an expired one comes back, a used one doesn't", async () => {
    const { userId } = await owner("ana@acme.com");
    for (const n of [1, 2, 3, 4, 5]) expect((await send(userId, `p${n}@x.com`)).left).toBe(5 - n);
    await expect(send(userId, "p6@x.com")).rejects.toMatchObject({ code: "invites.none_left" });
    // p1 signs up with its link.
    const [p1] = await db.select().from(invitations).where(eq(invitations.email, "p1@x.com"));
    await db
      .update(invitations)
      .set({ usedAt: at(DAY), tokenHash: null })
      .where(eq(invitations.id, p1?.id ?? ""));
    // Fifteen days on, the other four expired unused: four come back.
    const later = at(15 * DAY);
    expect((await memberInvites(db, userId, FIVE, later)).left).toBe(4);
    expect(await send(userId, "p6@x.com", later)).toEqual({ outcome: "sent", left: 3 });
    // An expired one can go again, and counts again.
    expect(await send(userId, "p2@x.com", later)).toEqual({ outcome: "sent", left: 2 });
  });

  test("an address invited already costs nothing and renews nothing", async () => {
    const ana = await owner("ana@acme.com");
    const cy = await owner("cy@acme.com");
    await send(ana.userId, "bo@x.com");
    expect(await send(cy.userId, "bo@x.com", at(DAY))).toEqual({ outcome: "already_invited", left: 5 });
    expect(await emailsTo("bo@x.com")).toHaveLength(1);
    // The operator's own invitation, and one the operator revoked, the same.
    await inviteEarlyAccess(db, { emails: ["op@x.com"], resend: true, publicUrl: APP }, T0);
    expect((await send(cy.userId, "op@x.com", at(DAY))).outcome).toBe("already_invited");
    const [op] = await db.select().from(invitations).where(eq(invitations.email, "op@x.com"));
    await revokeEarlyAccess(db, op?.id ?? "", at(DAY));
    expect((await send(cy.userId, "op@x.com", at(20 * DAY))).outcome).toBe("already_invited");
  });

  test("an address with an account is allowed, and answers the same as a new one", async () => {
    const { userId } = await owner("ana@acme.com");
    const bo = await account("bo@x.com");
    expect(await send(userId, "bo@x.com")).toEqual({ outcome: "sent", left: 4 });
    const [row] = await db.select().from(invitations).where(eq(invitations.email, "bo@x.com"));
    expect(row).toMatchObject({ userId: bo, invitedByUserId: userId, usedAt: T0 });
    expect((await memberInvites(db, userId, FIVE)).invites[0]?.state).toBe("signed_up");
  });

  test("refuses an address that isn't one, and the sender's own", async () => {
    const { userId } = await owner("ana@acme.com");
    await expect(send(userId, "nope")).rejects.toThrow(ValidationError);
    await expect(send(userId, "ANA@acme.com")).rejects.toMatchObject({ code: "invites.own_email" });
  });

  test("two sends at once can't pass the count", async () => {
    const { userId } = await owner("ana@acme.com");
    for (const n of [1, 2, 3, 4]) await send(userId, `p${n}@x.com`);
    const results = await Promise.allSettled([send(userId, "a@x.com"), send(userId, "b@x.com")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { code: "invites.none_left" } });
    // send() uses T0. Read the same clock, including the exact boundary for unused invitations.
    const current = await memberInvites(db, userId, FIVE, T0);
    expect(current.left).toBe(0);
    expect(current.invites).toHaveLength(5);
    expect((await memberInvites(db, userId, FIVE, at(14 * DAY - 1))).left).toBe(0);
    expect((await memberInvites(db, userId, FIVE, at(14 * DAY))).left).toBe(5);
  });

  test("an invitation a person sent signs its address up like the operator's", async () => {
    const { userId } = await owner("ana@acme.com");
    await send(userId, "bo@x.com");
    const [email] = await emailsTo("bo@x.com");
    const url = (email?.payload as { template: { url: string } } | undefined)?.template.url ?? "";
    const access = new URL(url).searchParams.get("access") ?? "";
    const bo = await account("bo@x.com", { confirmed: false });
    expect(await useEarlyAccess(db, { access, email: "bo@x.com", userId: bo }, at(DAY))).toBe(true);
    expect((await memberInvites(db, userId, FIVE, at(DAY))).invites[0]?.state).toBe("signed_up");
  });
});
