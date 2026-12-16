import { afterEach, beforeEach, expect, test } from "bun:test";
import { schema } from "@cyryx-orbit/db";
import { enqueueWaitlistContacts, queueEmail } from "@cyryx-orbit/engine";
import { landingOrigins } from "../src/http/human-check";
import { browser, createTestServer, type TestServer } from "./harness";

/** The landing page's own site. */
const LANDING = "https://orbit.example";

let t: TestServer;
beforeEach(async () => {
  t = await createTestServer({ env: { LANDING_URL: LANDING } });
});
afterEach(() => t.close());

test("without LANDING_URL there is no waiting list", async () => {
  await t.close();
  t = await createTestServer();
  expect((await browser(t)("/api/waitlist", { json: { email: "ana@acme.com" } })).status).toBe(404);
  expect((await browser(t)("/api/waitlist/confirm", { json: { token: "x" } })).status).toBe(404);
});

test("entries from before the sync are caught up as contacts, each in its status", async () => {
  await t.db.insert(schema.waitlistEntries).values([
    { email: "old@acme.com", confirmedAt: new Date("2026-10-01T12:00:00Z") },
    { email: "pending@acme.com", locale: "en" },
  ]);
  expect(await enqueueWaitlistContacts(t.db)).toBe(2);
  await t.drain();
  expect(
    t.email.contacts
      .map((c) => [c.email, c.properties.waitlist, c.properties.locale])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ).toEqual([
    ["old@acme.com", "confirmed", "en"],
    ["pending@acme.com", "pending", "en"],
  ]);
  expect(await enqueueWaitlistContacts(t.db)).toBe(2);
  await t.drain();
  expect(t.email.contacts.length).toBe(2);
});

test("the landing page's www twin is let in, never its http page", async () => {
  expect(landingOrigins("https://orbitteam.io")).toEqual(["https://orbitteam.io", "https://www.orbitteam.io"]);
  expect(landingOrigins("https://www.orbitteam.io")).toEqual(["https://www.orbitteam.io", "https://orbitteam.io"]);
  expect(landingOrigins("http://localhost:5173")).toEqual(["http://localhost:5173"]);
  expect(landingOrigins("http://127.0.0.1:8080")).toEqual(["http://127.0.0.1:8080"]);
  expect(landingOrigins(undefined)).toEqual([]);
});
test("legacy landing links cannot enroll, confirm or mail anyone", async () => {
  for (const path of ["/api/waitlist", "/api/waitlist/confirm"]) {
    const response = await browser(t)(path, {
      origin: LANDING,
      json: { email: "ana@acme.com", token: "x".repeat(32) },
    });
    expect(response.status).toBe(404);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  }
  expect(await t.db.select().from(schema.waitlistEntries)).toEqual([]);
  expect(await t.db.select().from(schema.outbox)).toEqual([]);
});

test("queued product invitations and waiting list confirmations are discarded on upgrade", async () => {
  const email = "old@example.com";
  for (const kind of ["early_access", "early_access_allowed", "waitlist_confirm"] as const) {
    await queueEmail(t.db, {
      orgId: null,
      key: kind,
      to: [email],
      template: { kind, email, locale: "en", url: LANDING, days: 14 },
    });
  }
  expect(await t.db.select().from(schema.outbox)).toHaveLength(3);
  await t.drain();
  expect(t.email.sent).toEqual([]);
});
