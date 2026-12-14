import { expect, test } from "bun:test";
import { and, eq, schema } from "@cyryx-orbit/db";
import {
  applyCommerce,
  commerceAction,
  commerceState,
  commerceView,
  emptyCommerce,
} from "../src/routes/app/master-commerce-domain";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

const now = Date.parse("2030-04-10T12:00:00Z");
const scope = { owner: "Ana", orgId: "one", memberSince: "2030-01-01", key: Buffer.alloc(32, 1) };
const selectors = [
  { kind: "hotel", quantity: 2, nights: 3, date: "2030-04-13" },
  { kind: "flight", quantity: 2, date: "2030-04-13" },
  { kind: "product", quantity: 2 },
];
const quote = (scenario: string, selection: unknown = selectors[2], version = 0) => ({
  op: "quote",
  version,
  request: { scenario, selection },
});
function draft(scenario: string, selection: unknown = selectors[2]) {
  const first = applyCommerce(emptyCommerce(), 0, commerceAction.parse(quote(scenario, selection)), scope, now);
  const state = applyCommerce(first.state, 1, { op: "select", index: 0, version: 1 }, scope, now).state;
  const view = commerceView(state, 2, scope, true, now);
  return { state, view, approve: approval(view) };
}
function approval(view: ReturnType<typeof commerceView>) {
  if (!view.review) throw new Error("No review");
  return {
    op: "confirm" as const,
    id: view.review.id,
    token: view.review.token,
    version: view.version,
    approve: "CONFIRM_SIMULATION" as const,
  };
}

test("distinct hotel, flight and merchandise offers change price, itinerary, seller, currency or terms only after a second approval", () => {
  for (const choice of selectors) {
    for (const scenario of ["price", "itinerary", "merchant", "currency", "terms"]) {
      const { state, view, approve } = draft(scenario, choice);
      expect(view.offers).toHaveLength(2);
      expect(view.offers[0]?.units).toBe(choice.kind === "hotel" ? 6 : 2);
      expect(JSON.stringify(state)).not.toContain(approve.token);
      const changed = applyCommerce(state, 2, approve, scope, now + 50);
      expect(changed.state.receipts).toHaveLength(0);
      expect(changed.state.notice).toBe("changed");
      expect(changed.state.review?.previous).toEqual(view.review?.selected);
      expect(changed.state.review?.selected).not.toEqual(view.review?.selected);
      expect(() => applyCommerce(changed.state, 3, { ...approve, version: 3 }, scope, now + 51)).toThrow();
      const second = approval(commerceView(changed.state, 3, scope, true, now + 55));
      expect(second.token).not.toBe(approve.token);
      const accepted = applyCommerce(changed.state, 3, second, scope, now + 60);
      expect(accepted.state.receipts).toHaveLength(1);
      expect(accepted.state.receipts[0]?.selected).toEqual(changed.state.review?.selected);
      expect(applyCommerce(accepted.state, 4, second, scope, now + 62).event).toBeUndefined();
    }
  }
});
test("an expired fare is hidden after reload and a fresh search works. Stock, token and workspace changes block dispatch", () => {
  const { state, approve } = draft("normal", selectors[1]);
  for (const modified of [
    { owner: "Luis" },
    { orgId: "two" },
    { memberSince: "tomorrow" },
    { key: Buffer.alloc(32, 2) },
  ]) {
    expect(() => applyCommerce(state, 2, approve, { ...scope, ...modified }, now)).toThrow();
  }
  const time = now + 180000;
  expect(commerceView(state, 2, scope, true, time).review).toBeNull();
  expect(applyCommerce(state, 2, approve, scope, time).state.notice).toBe("expired");
  expect(
    applyCommerce(state, 2, commerceAction.parse(quote("normal", selectors[0], 2)), scope, time).state.offers,
  ).toHaveLength(2);
  const out = draft("sold-out");
  const declined = applyCommerce(out.state, 2, out.approve, scope, now);
  expect(declined.state.notice).toBe("sold-out");
  expect(declined.state.receipts).toHaveLength(0);
  expect(declined.state.pending).toBeNull();
  const scarce = applyCommerce(
    emptyCommerce(),
    0,
    commerceAction.parse(quote("normal", { kind: "product", quantity: 4 })),
    scope,
    now,
  );
  expect(() => applyCommerce(scarce.state, 1, { op: "select", index: 1, version: 1 }, scope, now)).toThrow();
  const discarded = applyCommerce(state, 2, { op: "discard", version: 2 }, scope, now);
  expect(discarded.state.receipts).toHaveLength(0);
  expect(discarded.state.review).toBeNull();
  expect(() => applyCommerce(discarded.state, 3, approve, scope, now)).toThrow();
});
test("uncertainty survives reload and expiry, rejects a mismatched provider result and resolves either outcome exactly once", () => {
  for (const scenario of ["timeout", "declined"]) {
    const { state, approve } = draft(scenario);
    const dispatch = applyCommerce(state, 2, approve, scope, now);
    const reload = JSON.parse(JSON.stringify(dispatch.state));
    const view = commerceView(reload, 3, scope, true, now + 500000);
    expect(view.pending?.id).toBe(approve.id);
    expect(view.receipts).toHaveLength(0);
    expect(JSON.stringify(view)).not.toContain("providerResponse");
    expect(() =>
      applyCommerce(reload, 3, commerceAction.parse(quote("normal", selectors[1], 3)), scope, now),
    ).toThrow();
    const verify = { op: "verify" as const, id: approve.id, version: 3 };
    const tamper = structuredClone(reload);
    tamper.pending.selected.totalCents = 1;
    expect(() => applyCommerce(tamper, 3, verify, scope, now)).toThrow();
    expect(() => applyCommerce(reload, 3, verify, { ...scope, owner: "Bia" }, now)).toThrow();
    const result = applyCommerce(reload, 3, verify, scope, now + 500001);
    expect(result.event).toBe(scenario === "timeout" ? "verified" : "declined");
    expect(result.state.pending).toBeNull();
    expect(result.state.receipts.length).toBe(scenario === "timeout" ? 1 : 0);
  }
});
test("commerce pilot denies unapproved calls, separates tenants and guests, reconciles simultaneous attempts and separates refunds", async () => {
  const off = await createTestServer();
  const root = (orgId: string) => "/api/app/organizations/" + orgId + "/master/commerce";
  try {
    const admin = browser(off);
    await signUp(admin, "administrator@example.com");
    const isolated = await seedOrg(admin);
    expect((await admin(root(isolated.orgId))).status).toBe(404);
  } finally {
    await off.close();
  }
  const t = await createTestServer({ env: { ORBIT_PILOT_FEATURES: "commerce", ALLOW_SIGNUP: "true" } });
  try {
    const owner = browser(t);
    await signUp(owner, "pilot-a@example.com");
    const { orgId } = await seedOrg(owner);
    const path = root(orgId);
    const other = browser(t);
    await signUp(other, "pilot-b@example.com");
    const second = await seedOrg(other);
    const guest = await joinByInvitation(t, owner, orgId, "pilot-c@example.com");
    const post = (json: unknown) => owner(path, { json });
    const read = async (response: Response) => {
      if (response.status !== 200) throw new Error(String(response.status) + " " + (await response.text()));
      expect(response.headers.get("cache-control")).toContain("no-store");
      return commerceState.parse(await response.json());
    };
    expect((await browser(t)(path)).status).toBe(401);
    expect((await other(path)).status).toBe(403);
    expect((await owner(root(second.orgId))).status).toBe(403);
    const init = await read(await owner(path));
    expect(init.writes).toBe(true);
    expect(init.receipts).toEqual([]);
    for (const invalid of [
      quote("live"),
      quote("normal", { kind: "product", quantity: 5 }),
      { ...quote("normal"), card: "NOT_ACCEPTED" },
      quote("normal", { kind: "hotel", quantity: 1, date: "2024-01-13", nights: 1 }),
    ]) {
      expect((await post(invalid)).status).toBe(400);
    }
    const checked = await read(await post(quote("timeout")));
    const selected = await read(await post({ op: "select", version: checked.version, index: 0 }));
    const payload = approval(selected);
    expect((await post({ ...payload, approve: false })).status).toBe(400);
    expect((await post({ ...payload, price: 0 })).status).toBe(400);
    expect((await post({ ...payload, token: "demo_" + "b".repeat(64) })).status).toBe(409);
    const me = await guest("/api/app/me");
    const guestId = ((await me.json()) as { user: { id: string } }).user.id;
    expect((await read(await guest(path))).review).toBeNull();
    const members = schema.organizationMembers;
    await t.db
      .update(members)
      .set({ outsideOf: "Guest" })
      .where(and(eq(members.orgId, orgId), eq(members.userId, guestId)));
    expect((await guest(path)).status).toBe(403);
    const org = schema.organizations;
    await t.db.update(org).set({ standing: "hold" }).where(eq(org.id, orgId));
    expect((await read(await owner(path))).review?.token).toBe("");
    expect((await post(payload)).status).toBe(403);
    await t.db.update(org).set({ standing: "active" }).where(eq(org.id, orgId));
    const parallel = await Promise.all([post(payload), post(payload)]);
    const pending = await read(parallel[0]);
    expect((await read(parallel[1])).version).toBe(pending.version);
    expect(pending.pending?.id).toBe(payload.id);
    expect(pending.receipts).toHaveLength(0);
    expect((await post(quote("normal", selectors[2], pending.version))).status).toBe(409);
    const verify = { op: "verify", version: pending.version, id: payload.id };
    const result = await read(await post(verify));
    expect((await read(await post(verify))).receipts).toEqual(result.receipts);
    expect((await read(await post(payload))).receipts).toHaveLength(1);
    const order = result.receipts[0];
    if (!order) throw new Error("No receipt");
    const refund = { op: "refund", version: result.version, id: order.id, approve: "REFUND_SIMULATION" };
    expect((await post(refund)).status).toBe(409);
    const cancelled = await read(
      await post({ op: "cancel", version: result.version, id: order.id, approve: "CANCEL_SIMULATION" }),
    );
    expect(cancelled.receipts[0]?.cancelledAt).toBeGreaterThan(0);
    expect(cancelled.receipts[0]?.refundedAt).toBeNull();
    const release = { ...refund, version: cancelled.version };
    const refunded = await read(await post(release));
    expect(refunded.receipts[0]?.refundedCents).toBe(order.selected.totalCents - order.selected.cancellationFeeCents);
    expect(refunded.receipts[0]?.refundCode).toStartWith("SIM-REF-");
    expect((await post(release)).status).toBe(409);
    const rows = await t.db.select().from(schema.orbitRecords).where(eq(schema.orbitRecords.area, "commerce-demo"));
    expect(JSON.stringify(rows)).not.toContain(payload.token);
  } finally {
    await t.close();
  }
}, 90000);
