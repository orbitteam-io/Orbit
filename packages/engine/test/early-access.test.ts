import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createFakeEmailSender } from "@cyryx-orbit/adapters";
import { type Database, eq, schema } from "@cyryx-orbit/db";
import { createTestDatabase } from "@cyryx-orbit/db/testing";
import {
  createInvitation,
  createOrganization,
  enqueueWaitlistContacts,
  importWaitlist,
  isSignupAllowed,
  type SignupPolicy,
  saveWaitlistContact,
  setSignupMode,
  signupAdmission,
  signupMode,
  ValidationError,
} from "../src";

const { waitlistEntries, outbox } = schema;

let db: Database;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await createTestDatabase());
});
afterEach(() => close());

const CLOSED: SignupPolicy = { allowSignup: false, ownerByLink: false };
const T0 = new Date("2026-11-02T12:00:00.000Z");
const MIN = 60_000;
const DAY = 86_400_000;
const at = (ms: number) => new Date(T0.getTime() + ms);

let accounts = 0;
// A millisecond apart, in order: made back to back they could share `created_at`, and the installation's owner (the
// earliest) would then be picked by a random id.
async function account(email: string, locale?: "en" | "pt-BR") {
  const id = `user_${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = new Date(T0.getTime() - DAY + accounts++);
  await db.insert(schema.users).values({ id, name: email.split("@")[0] ?? "x", email, createdAt, locale });
  return id;
}

describe("the sign-up mode", () => {
  test("no row reads as invite; it changes live, and changedAt moves only when the mode does", async () => {
    expect(await signupMode(db)).toEqual({ mode: "invite", changedAt: null });
    expect(await setSignupMode(db, "invite", at(1))).toEqual({ mode: "invite", changedAt: null });
    expect(await setSignupMode(db, "open", at(2))).toEqual({ mode: "open", changedAt: at(2) });
    expect(await setSignupMode(db, "open", at(3))).toEqual({ mode: "open", changedAt: at(2) });
    expect(await setSignupMode(db, "invite", at(4))).toEqual({ mode: "invite", changedAt: at(4) });
  });
});

describe("who may sign up", () => {
  test("in order: ALLOW_SIGNUP, the first account, the live mode, a workspace invitation", async () => {
    // No account yet: the first one, unless the owner's link or key makes it.
    expect(await signupAdmission(db, "ana@acme.com", CLOSED)).toBe("first");
    expect(await signupAdmission(db, "ana@acme.com", { allowSignup: false, ownerByLink: true })).toBeNull();
    expect(await signupAdmission(db, "ana@acme.com", { allowSignup: true, ownerByLink: true })).toBeNull();
    const owner = await account("owner@acme.com");
    expect(await signupAdmission(db, "ana@acme.com", CLOSED)).toBeNull();
    // ALLOW_SIGNUP forces it open, whatever the mode.
    expect(await signupAdmission(db, "ana@acme.com", { allowSignup: true, ownerByLink: false })).toBe("open");
    expect(await signupAdmission(db, "ana@acme.com", { allowSignup: true, ownerByLink: true })).toBe("open");
    // The live mode lets anyone in, and back.
    await setSignupMode(db, "open");
    expect(await signupAdmission(db, "ana@acme.com", CLOSED)).toBe("open");
    expect(await isSignupAllowed(db, "ana@acme.com", CLOSED)).toBe(true);
    // Never on a server that is its agents' computer.
    expect(await signupAdmission(db, "ana@acme.com", { ...CLOSED, hostComputer: true })).toBeNull();
    await setSignupMode(db, "invite");
    expect(await isSignupAllowed(db, "ana@acme.com", CLOSED)).toBe(false);
    // A pending workspace invitation, as before.
    const { organization } = await createOrganization(db, owner, { name: "Acme" });
    // Made and read at the test's clock: made at the real one, it would outlive `at(400 * DAY)` once that date is near.
    await createInvitation(db, owner, organization.id, { email: "Ana@Acme.com", role: "member" }, T0);
    expect(await signupAdmission(db, " ANA@acme.com ", CLOSED, { now: T0 })).toBe("invitation");
    expect(await signupAdmission(db, "ana@acme.com", CLOSED, { now: at(400 * DAY) })).toBeNull();
  });
});
describe("the waiting list", () => {
  test("import: confirmed entries in the list's order, deduplicated, invalid ones by index; a repeat changes nothing", async () => {
    await db.insert(waitlistEntries).values([
      { email: "landing@acme.com", locale: "en", source: "landing", createdAt: at(-DAY) },
      { email: "done@acme.com", source: "landing", createdAt: at(-DAY), confirmedAt: at(-DAY) },
    ]);
    const input = [
      { email: "First@Acme.com" },
      { email: "nope" },
      { email: "second@acme.com", locale: "en" as const },
      { email: " first@acme.com " },
      { email: "landing@acme.com" },
      { email: "done@acme.com" },
      { email: "past@acme.com", joinedAt: new Date("2025-06-01T00:00:00.000Z") },
      { email: "future@acme.com", joinedAt: at(DAY) },
      { email: `${"a".repeat(250)}@acme.com` },
    ];
    expect(await importWaitlist(db, input, T0)).toEqual({ added: 4, confirmed: 1, unchanged: 2, invalid: [1, 8] });
    const rows = new Map((await db.select().from(waitlistEntries)).map((r) => [r.email, r]));
    expect(rows.get("first@acme.com")).toMatchObject({ source: "import", locale: "en", createdAt: T0 });
    expect(rows.get("second@acme.com")).toMatchObject({ source: "import", locale: "en", createdAt: at(2) });
    expect(rows.get("past@acme.com")?.createdAt).toEqual(new Date("2025-06-01T00:00:00.000Z"));
    expect(rows.get("future@acme.com")?.createdAt).toEqual(T0);
    for (const r of rows.values()) expect(r.confirmedAt).toBeInstanceOf(Date);
    expect(rows.get("landing@acme.com")).toMatchObject({
      source: "landing",
      locale: "en",
      createdAt: at(-DAY),
      confirmedAt: T0,
    });
    expect(await importWaitlist(db, input, at(MIN))).toEqual({ added: 0, confirmed: 0, unchanged: 7, invalid: [1, 8] });
    await expect(
      importWaitlist(
        db,
        Array.from({ length: 5001 }, (_, i) => ({ email: `p${i}@acme.com` })),
      ),
    ).rejects.toThrow(ValidationError);
  });

  test("imported entries never reach the email provider's contacts, at import or at boot", async () => {
    await db.insert(waitlistEntries).values({ email: "landing@acme.com", source: "landing", confirmedAt: T0 });
    await importWaitlist(db, [{ email: "imported@acme.com" }]);
    const contacts = () =>
      db.select({ payload: outbox.payload }).from(outbox).where(eq(outbox.kind, "waitlist.contact"));
    expect(await contacts()).toEqual([]);
    expect(await enqueueWaitlistContacts(db)).toBe(1);
    const [landing] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.email, "landing@acme.com"));
    expect(await contacts()).toEqual([{ payload: { entryId: landing?.id } }]);
    const [imported] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.email, "imported@acme.com"));
    const sender = createFakeEmailSender();
    await saveWaitlistContact(db, sender, imported?.id ?? "");
    expect(sender.contacts).toEqual([]);
  });
});
