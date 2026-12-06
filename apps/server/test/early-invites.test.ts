import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import { browser, createTestServer, signUp, type TestServer } from "./harness";

let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

const INVITES = { EARLY_ACCESS_MEMBER_INVITES: "5" };
type Invites = { closed: string | null; quota: number; left: number; days: number; invites: { email: string }[] };

async function ownerWithWorkspace(server: TestServer) {
  const person = browser(server);
  await signUp(person, "ana@example.com");
  const res = await person("/api/app/organizations", { json: { name: "Acme", context: "Acme builds rockets." } });
  const { organization } = (await res.json()) as { organization: { id: string } };
  return { person, orgId: organization.id };
}

describe("early-access invitations from the app", () => {
  test("none on a server that gives none", async () => {
    t = await createTestServer();
    const { person } = await ownerWithWorkspace(t);
    expect(await (await person("/api/app/account/invites")).json()).toMatchObject({ closed: "off", left: 0 });
    const res = await person("/api/app/account/invites", { json: { email: "bo@example.com" } });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "invites.off" } });
  });

  test("signed out: 401", async () => {
    t = await createTestServer({ env: INVITES });
    expect((await browser(t)("/api/app/account/invites")).status).toBe(401);
  });

  test("an owner sends five, the email names them, the sixth is refused", async () => {
    t = await createTestServer({ env: INVITES });
    const { person } = await ownerWithWorkspace(t);
    expect(await (await person("/api/app/account/invites")).json()).toMatchObject({
      closed: null,
      quota: 5,
      left: 5,
      days: 14,
      invites: [],
    });
    for (const n of [1, 2, 3, 4, 5]) {
      const res = await person("/api/app/account/invites", { json: { email: `p${n}@example.com` } });
      expect(await res.json()).toEqual({ outcome: "sent", left: 5 - n });
    }
    const res = await person("/api/app/account/invites", { json: { email: "p6@example.com" } });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: "invites.none_left" } });
    const mine = (await (await person("/api/app/account/invites")).json()) as Invites;
    expect(mine.invites.map((i) => i.email)).toHaveLength(5);
    await t.drain();
    const mail = t.email.sent.find((m) => m.to.includes("p1@example.com"));
    expect(mail?.html).toContain("ana");
    expect(mail?.html).toContain("/signup?email=p1%40example.com&amp;access=");
  });

  test("a workspace waiting for payment sends none until it is paid", async () => {
    t = await createTestServer({ env: INVITES });
    const { person, orgId } = await ownerWithWorkspace(t);
    await t.db
      .update(schema.organizations)
      .set({ standing: "hold", standingReason: "payment", standingNotice: "shown" })
      .where(eq(schema.organizations.id, orgId));
    expect(await (await person("/api/app/account/invites")).json()).toMatchObject({ closed: "not_eligible" });
    const res = await person("/api/app/account/invites", { json: { email: "bo@example.com" } });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "invites.not_eligible" } });
  });

  test("an invited address signs up with its link on a closed server", async () => {
    t = await createTestServer({ env: INVITES });
    const { person } = await ownerWithWorkspace(t);
    await person("/api/app/account/invites", { json: { email: "bo@example.com" } });
    await t.drain();
    const mail = t.email.sent.find((m) => m.to.includes("bo@example.com"));
    const access = /access=([\w-]{43})/.exec(mail?.html ?? "")?.[1] ?? "";
    expect(access).toHaveLength(43);
    const bo = browser(t);
    const closed = await bo("/api/auth/sign-up/email", {
      json: { email: "bo@example.com", password: "correct horse battery", name: "bo" },
    });
    expect(closed.status).toBe(403);
    const res = await bo("/api/auth/sign-up/email", {
      json: { email: "bo@example.com", password: "correct horse battery", name: "bo" },
      headers: { "x-early-access": access },
    });
    expect(res.status).toBe(200);
  });
});
