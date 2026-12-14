import { expect, test } from "bun:test";
import {
  type DiningReview,
  type DiningSearch,
  type DiningWorkspace,
  diningCalendar,
  dinnerFromText,
} from "@cyryx-orbit/client/lib/dining";
import {
  beginDining,
  emptyLedger,
  holdDining,
  pacificTime,
  releaseDining,
  searchDining,
  verifyDining,
  visibleDining,
} from "../src/routes/app/dining-engine";
import { emptySandbox, importSimulation, sandboxProvider } from "../src/routes/app/dining-provider";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

const now = Date.parse("2026-12-13T20:00:00Z");
const scope = { orgId: "one", userId: "alice" };
const query = dinnerFromText("Jantar de aniversário para seis em São Francisco, sexta por volta das 19h", now);
function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Missing test fixture");
  return value;
}
function slot(result: DiningSearch, index = 0) {
  return {
    operation: "book" as const,
    searchId: result.id,
    slotId: required(result.venues[0]?.slots[index]).id,
    simulateTimeout: false,
  };
}
function confirm(review: DiningReview) {
  return { actionId: review.actionId, hash: review.hash, click: "CONFIRM" as const, termsAccepted: true as const };
}
function fixture(timeout = false) {
  const ledger = emptyLedger();
  const search = searchDining(ledger, query, now);
  const review = holdDining(ledger, scope, { ...slot(search), simulateTimeout: timeout }, now);
  return { ledger, search, review, input: confirm(review) };
}

test("a Lens hint only fills a draft, and the date resolves in the branch zone", () => {
  expect(query).toMatchObject({
    city: "San Francisco",
    date: "2026-12-18",
    time: "19:00",
    occasion: "birthday",
    party: 6,
    checkCalendar: false,
  });
  expect(dinnerFromText("Table for two in SF on Tuesday at 8 pm", now)).toMatchObject({
    party: 2,
    date: "2026-12-15",
    time: "20:00",
  });
  expect(dinnerFromText("Dinner in London", now)).toMatchObject({ city: "", time: "", date: "", party: 0 });
  expect(dinnerFromText("Dinner for four next Saturday at 7:30 pm in SF", now)).toMatchObject({
    party: 4,
    time: "19:30",
    date: "2026-12-19",
  });
  expect(pacificTime("2026-12-18", "19:00")).toBe(Date.parse("2026-12-19T03:00:00Z"));
  expect(pacificTime("2026-07-18", "19:00")).toBe(Date.parse("2026-07-19T02:00:00Z"));
  for (const [day, t] of [
    ["2026-03-08", "02:30"],
    ["2026-11-01", "01:15"],
    ["2026-11-31", "19:00"],
  ] as const)
    expect(() => pacificTime(day, t)).toThrow();
});
test("inventory distinguishes a full, call-only and unsupported venue, including homonymous branches", () => {
  const { search, ledger } = fixture();
  expect(search.venues.map((venue) => venue.status)).toEqual([
    "available",
    "available",
    "available",
    "available",
    "full",
    "call",
    "uncovered",
  ]);
  expect(search.venues[0]?.name).toBe(search.venues[2]?.name);
  expect(search.venues[0]?.id).not.toBe(search.venues[2]?.id);
  expect(search.venues.slice(-3).every((venue) => venue.slots.length === 0)).toBe(true);
  for (const venue of search.venues)
    for (const s of venue.slots)
      if (s.conditions !== "standard") {
        expect(() => holdDining(ledger, scope, { ...slot(search), slotId: s.id }, now)).toThrow();
      }
  expect(searchDining(ledger, { ...query, city: "Seattle" }, now).venues).toEqual([]);
  expect(
    searchDining(ledger, { ...query, maxPrice: 2, patio: true, accessible: true }, now).venues.map((v) => v.id),
  ).toEqual(["harbor"]);
});
test("selecting another time or releasing a hold invalidates approval and a fee change never commits", () => {
  const { ledger, input, search } = fixture();
  const next = holdDining(ledger, scope, slot(search, 1), now);
  expect(() => beginDining(ledger, scope, input, now)).toThrow();
  expect(() => releaseDining(ledger, input.actionId)).toThrow();
  expect(() => beginDining(ledger, { ...scope, orgId: "two" }, confirm(next), now)).toThrow();
  expect(() => beginDining(ledger, { ...scope, userId: "bob" }, confirm(next), now)).toThrow();
  expect(() => beginDining(ledger, scope, confirm(next), next.expiresAt)).toThrow();
  next.offer.dueCents = 100;
  expect(() => beginDining(ledger, scope, confirm(next), now)).toThrow();
  releaseDining(ledger, next.actionId);
  expect(() => beginDining(ledger, scope, confirm(next), now)).toThrow();
  expect(ledger.pending).toBeNull();
});
test("100 interrupted simulations reconcile with one receipt each and reject mismatched proofs", () => {
  const ids = new Set<string>();
  for (let i = 0; i < 100; i++) {
    const { ledger, input } = fixture(true);
    expect(beginDining(ledger, scope, input, now)).toEqual({ submitted: true, verify: false });
    const restored = structuredClone(ledger);
    expect(beginDining(restored, scope, input, now).submitted).toBe(false);
    expect(() => searchDining(restored, query, now)).toThrow();
    const invalid = structuredClone(restored);
    required(invalid.pending).proof.offerHash = "other branch";
    expect(() => verifyDining(invalid, input.actionId, now)).toThrow();
    expect(invalid.history).toHaveLength(0);
    expect(verifyDining(restored, input.actionId, now + 600_000)).toBe(true);
    expect(verifyDining(restored, input.actionId, now + 601_000)).toBe(false);
    expect(restored.history).toHaveLength(1);
    ids.add(required(restored.history[0]).receipt.code);
  }
  expect(ids.size).toBe(100);
});
test("the same slot cannot be purchased twice, a change preserves the old receipt while pending, cancellation updates one UID", () => {
  const { ledger, input } = fixture();
  beginDining(ledger, scope, input, now);
  verifyDining(ledger, input.actionId, now);
  const first = required(ledger.history[0]).receipt;
  const next = searchDining(ledger, query, now);
  const duplicate = holdDining(ledger, scope, slot(next), now);
  expect(() => beginDining(ledger, scope, confirm(duplicate), now)).toThrow();
  const change = holdDining(ledger, scope, { ...slot(next, 1), operation: "change", original: first }, now);
  beginDining(ledger, scope, confirm(change), now);
  expect(visibleDining(ledger, true, now).receipts).toEqual([first]);
  verifyDining(ledger, change.actionId, now);
  const second = required(ledger.history[1]).receipt;
  expect(second.code).toBe(first.code);
  expect(second.offer.at).not.toBe(first.offer.at);
  expect(() =>
    holdDining(ledger, scope, { operation: "cancel", original: first, simulateTimeout: false }, now),
  ).toThrow();
  expect(() =>
    holdDining(
      ledger,
      scope,
      { operation: "cancel", original: second, simulateTimeout: false },
      second.offer.cancelBefore,
    ),
  ).toThrow();
  const cancel = holdDining(ledger, scope, { operation: "cancel", original: second, simulateTimeout: false }, now);
  beginDining(ledger, scope, confirm(cancel), now);
  verifyDining(ledger, cancel.actionId, now);
  const [final] = visibleDining(ledger, true, now).receipts;
  expect(final).toMatchObject({ id: first.id, state: "cancelled", version: 3, code: first.code });
  expect(diningCalendar(required(final))).toContain("STATUS:CANCELLED");
  expect(diningCalendar(required(final))).toContain(`UID:${first.id}@dining.invalid`);
  expect(diningCalendar(required(final))).not.toContain("ATTENDEE");
});

test("authenticated PGlite simulation keeps free/busy private, isolates guests and serializes double clicks", async () => {
  const t = await createTestServer({ env: { ORBIT_PILOT_FEATURES: "dining,dining-write" } });
  try {
    const owner = browser(t);
    await signUp(owner, "dining@example.com");
    const { orgId, agentId } = await seedOrg(owner);
    const member = await joinByInvitation(t, owner, orgId, "second-diner@example.com");
    const prefix = `/api/app/organizations/${orgId}`;
    const route = `${prefix}/master/dining/`;
    const read = async () => (await (await owner(`${route}bookings`)).json()) as DiningWorkspace;
    expect((await browser(t)(`${route}bookings`)).status).toBe(401);
    expect((await owner(`${route}search`, { json: { ...query, provider: "live" } })).status).toBe(400);
    const searchInput = dinnerFromText("Dinner for six in SF on Friday at 7 pm");
    const target = pacificTime(searchInput.date, "19:00");
    const event = await owner(`${prefix}/calendar/events`, {
      json: {
        title: "Never show this title",
        start: new Date(target).toISOString(),
        end: new Date(target + 15 * 60_000).toISOString(),
        participants: [{ type: "agent", id: agentId }],
      },
    });
    expect(event.status).toBe(201);
    const found = await owner(`${route}search`, { json: { ...searchInput, checkCalendar: true } });
    expect(found.status).toBe(200);
    expect(found.headers.get("Cache-Control")).toContain("no-store");
    const result = (await found.json()) as DiningSearch;
    expect(JSON.stringify(result)).not.toContain("Never show this title");
    expect(result.venues[0]?.slots[0]?.busy).toBe(true);
    const held = await owner(`${route}holds`, { json: { ...slot(result, 2), simulateTimeout: true } });
    expect(held.status).toBe(200);
    const heldState = (await held.json()) as DiningWorkspace;
    const review = required(heldState.review);
    const approval = confirm(review);
    expect((await member(`${route}bookings`, { json: approval })).status).not.toBe(200);
    expect((await owner(`${route}bookings`, { json: { ...approval, termsAccepted: false } })).status).toBe(400);
    expect((await owner(`${route}bookings`, { json: { ...approval, hash: "4".repeat(64) } })).status).toBe(409);
    const responses = await Promise.all([
      owner(`${route}bookings`, { json: approval }),
      owner(`${route}bookings`, { json: approval }),
    ]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect((await read()).pending?.actionId).toBe(review.actionId);
    expect((await read()).receipts).toHaveLength(0);
    expect((await owner(`${route}search`, { json: searchInput })).status).toBe(409);
    const verify = { actionId: review.actionId };
    expect((await member(`${route}verify`, { json: verify })).status).toBe(404);
    const flags = t.config.ORBIT_PILOT_FEATURES;
    t.config.ORBIT_PILOT_FEATURES = ["dining"];
    expect((await read()).writes).toBe(false);
    expect((await owner(`${route}bookings`, { json: approval })).status).toBe(403);
    expect((await owner(`${route}verify`, { json: verify })).status).toBe(200);
    expect((await owner(`${route}verify`, { json: verify })).status).toBe(200);
    t.config.ORBIT_PILOT_FEATURES = flags;
    const current = await read();
    expect(current.receipts).toHaveLength(1);
    const booking = required(current.receipts[0]);
    expect(booking.offer.time).toBe(required(result.venues[0]?.slots[2]?.time));
    expect((await member(`${route}bookings/${booking.id}`)).status).toBe(404);
    expect((await owner(`${route}bookings/${booking.id}`)).status).toBe(200);
    const calendarJson = { id: booking.id, version: booking.version, click: "ADD_PRIVATE_TEST_EVENT" };
    const testEvents = async (client: typeof owner) => {
      const result = await client(
        `${prefix}/calendar?from=${new Date(target - 4 * 3600000).toISOString()}&to=${new Date(target + 5 * 3600000).toISOString()}`,
      );
      const { events } = (await result.json()) as {
        events: { id: string; title: string; start: string; participants: unknown[] }[];
      };
      return events.filter((event) => event.title.startsWith("[Orbit simulation]"));
    };
    expect(await testEvents(owner)).toHaveLength(0);
    expect((await member(`${route}calendar`, { json: calendarJson })).status).not.toBe(200);
    expect((await owner(`${route}calendar`, { json: { ...calendarJson, recipients: ["invalid"] } })).status).toBe(400);
    expect((await owner(`${route}calendar`, { json: calendarJson })).status).toBe(200);
    expect((await owner(`${route}calendar`, { json: calendarJson })).status).toBe(200);
    const originalEvents = await testEvents(owner);
    expect(originalEvents).toHaveLength(1);
    expect(originalEvents[0]?.participants).toHaveLength(1);
    expect(await testEvents(member)).toHaveLength(0);
    const nextSearch = await owner(`${route}search`, { json: searchInput });
    const nextResult = (await nextSearch.json()) as DiningSearch;
    const change = await owner(`${route}holds`, {
      json: { ...slot(nextResult, 3), operation: "change", original: { id: booking.id, version: 1 } },
    });
    const changeReview = required(((await change.json()) as DiningWorkspace).review);
    expect((await owner(`${route}bookings`, { json: confirm(changeReview) })).status).toBe(200);
    expect(await testEvents(owner)).toEqual(originalEvents);
    expect((await owner(`${route}calendar`, { json: calendarJson })).status).toBe(409);
    const update = { ...calendarJson, version: 2, click: "UPDATE_PRIVATE_TEST_EVENT" };
    expect((await owner(`${route}calendar`, { json: update })).status).toBe(200);
    const updated = await testEvents(owner);
    expect(updated).toHaveLength(1);
    expect(updated[0]?.id).toBe(originalEvents[0]?.id);
    expect(updated[0]?.start).toBe(new Date(changeReview.offer.at).toISOString());
    const cancel = await owner(`${route}holds`, {
      json: { operation: "cancel", original: { id: booking.id, version: 2 }, simulateTimeout: false },
    });
    expect(cancel.status).toBe(200);
    const cancelReview = required(((await cancel.json()) as DiningWorkspace).review);
    expect((await owner(`${route}bookings`, { json: confirm(cancelReview) })).status).toBe(200);
    expect((await read()).receipts).toMatchObject([{ state: "cancelled", version: 3, id: booking.id }]);
    expect(await testEvents(owner)).toHaveLength(1);
    const remove = { ...calendarJson, version: 3, click: "REMOVE_PRIVATE_TEST_EVENT" };
    expect((await owner(`${route}calendar`, { json: remove })).status).toBe(200);
    expect((await owner(`${route}calendar`, { json: remove })).status).toBe(200);
    expect(await testEvents(owner)).toHaveLength(0);
  } finally {
    await t.close();
  }
}, 45_000);

test("a Lens request with conflicting dates, multiple times or a non-Pacific clock needs user input", () => {
  for (const hint of [
    "Friday or Sunday",
    "Friday 2026-12-19",
    "tomorrow or today",
    "2026-12-18 and 2026-12-19",
    "Friday 12/08",
  ])
    expect(dinnerFromText(hint, now).date).toBe("");
  for (const hint of ["7 pm or 8 pm", "19:00 Eastern", "19h BRT", "19:99", "16 pm", "19h ou 20h"])
    expect(dinnerFromText(hint, now).time).toBe("");
  expect(dinnerFromText("Friday 2026-12-18 at 7:00 pm", now)).toMatchObject({ date: "2026-12-18", time: "19:00" });
  expect(dinnerFromText("Sexta às 19h30", now).time).toBe("19:30");
});

test("a read-only provider cannot commit a hold and an in-flight proof is read from a separate ledger", () => {
  const state = emptySandbox();
  const write = sandboxProvider(state, scope, true);
  const read = sandboxProvider(state, scope, false);
  const ledger = emptyLedger();
  const search = searchDining(ledger, query, now, undefined, read);
  expect(() => holdDining(ledger, scope, slot(search), now, read)).toThrow();
  expect(ledger.review).toBeNull();
  const review = holdDining(ledger, scope, { ...slot(search), simulateTimeout: true }, now, write);
  expect(() => beginDining(ledger, scope, confirm(review), now, read)).toThrow();
  expect(Object.keys(state.reservations)).toHaveLength(0);
  const sent = beginDining(ledger, scope, confirm(review), now, write);
  expect(sent).toEqual({ submitted: true, verify: false });
  expect(Object.keys(state.holds)).toHaveLength(0);
  const restored = structuredClone(state);
  expect(() => verifyDining(ledger, review.actionId, now, sandboxProvider(emptySandbox(), scope, false))).toThrow();
  expect(() =>
    verifyDining(ledger, review.actionId, now, sandboxProvider(restored, { ...scope, userId: "other" }, false)),
  ).toThrow();
  expect(() =>
    verifyDining(ledger, review.actionId, now, sandboxProvider(restored, { ...scope, orgId: "two" }, false)),
  ).toThrow();
  required(state.reservations[review.bookingId]).proof.offerHash = "wrong";
  expect(() => verifyDining(ledger, review.actionId, now, read)).toThrow();
  expect(ledger.history).toHaveLength(0);
  expect(ledger.pending).not.toBeNull();
  const offline = sandboxProvider(restored, scope, false);
  expect(verifyDining(ledger, review.actionId, now + 600_000, offline)).toBe(true);
  expect(verifyDining(ledger, review.actionId, now + 601_000, offline)).toBe(false);
  expect(required(restored.reservations[review.bookingId]).awaiting).toBe(false);
  expect(JSON.stringify(restored)).not.toContain("alice");
});

test("a competing guest sees expired holds free up, and a migrated pending receipt stays locked for reconciliation", () => {
  const state = emptySandbox();
  const alice = sandboxProvider(state, scope, true);
  const bob = sandboxProvider(state, { ...scope, userId: "bob" }, true);
  const ledger = emptyLedger();
  const search = searchDining(ledger, query, now, undefined, alice);
  const review = holdDining(ledger, scope, { ...slot(search), simulateTimeout: true }, now, alice);
  const visible = (port: typeof alice, when: number) =>
    port.search(query, when).venues[0]?.slots.some((s) => s.at === review.offer.at);
  expect(visible(bob, now)).toBe(false);
  expect(visible(bob, review.expiresAt)).toBe(true);
  expect(() => beginDining(ledger, scope, confirm(review), review.expiresAt, alice)).toThrow();
  const old = fixture(true);
  beginDining(old.ledger, scope, old.input, now);
  delete old.ledger.local;
  expect(() => importSimulation(emptySandbox(), { ...scope, userId: "wrong" }, old.ledger, now)).toThrow();
  importSimulation(state, scope, old.ledger, now);
  expect(visible(bob, now)).toBe(false);
  expect(verifyDining(old.ledger, old.review.actionId, now, alice)).toBe(true);
  const migrated = emptySandbox();
  importSimulation(migrated, scope, old.ledger, now);
  const next = sandboxProvider(migrated, scope, true);
  const other = sandboxProvider(migrated, { ...scope, userId: "bob" }, true);
  expect(visible(other, now)).toBe(false);
  const original = required(old.ledger.history[0]).receipt;
  const cancel = holdDining(old.ledger, scope, { operation: "cancel", original, simulateTimeout: false }, now, next);
  beginDining(old.ledger, scope, confirm(cancel), now, next);
  verifyDining(old.ledger, cancel.actionId, now, next);
  expect(visible(other, now)).toBe(true);
  expect(Object.keys(migrated.reservations)).toHaveLength(0);
});

test("two authorized actors cannot hold or confirm one branch slot concurrently; other workspaces keep independent stock", async () => {
  const t = await createTestServer({ env: { ALLOW_SIGNUP: "true", ORBIT_PILOT_FEATURES: "dining,dining-write" } });
  try {
    const owner = browser(t);
    await signUp(owner, "one@dining.example");
    const { orgId } = await seedOrg(owner);
    const colleague = await joinByInvitation(t, owner, orgId, "two@dining.example", { role: "admin" });
    const other = browser(t);
    await signUp(other, "other@dining.example");
    const separate = await seedOrg(other);
    const base = (org: string) => "/api/app/organizations/" + org + "/master/dining/";
    const url = base(orgId);
    const params = dinnerFromText("Dinner for six in SF Friday at 7 pm");
    const search = async (client: typeof owner, org = orgId) => {
      const r = await client(base(org) + "search", { json: params });
      expect(r.status).toBe(200);
      return (await r.json()) as DiningSearch;
    };
    const [a, b] = await Promise.all([search(owner), search(colleague)]);
    const holds = await Promise.all([
      owner(url + "holds", { json: slot(a) }),
      colleague(url + "holds", { json: slot(b) }),
    ]);
    expect(holds.map((r) => r.status).sort()).toEqual([200, 409]);
    const [winner, loser] = holds[0].ok ? [owner, colleague] : [colleague, owner];
    const review = required(((await required(holds.find((r) => r.ok)).json()) as DiningWorkspace).review);
    const visible = (s: DiningSearch) => s.venues[0]?.slots.some((v) => v.at === review.offer.at);
    expect(visible(await search(loser))).toBe(false);
    expect(visible(await search(other, separate.orgId))).toBe(true);
    expect((await loser(url + "release", { json: { actionId: review.actionId } })).status).toBe(200);
    expect(visible(await search(loser))).toBe(false);
    expect((await winner(url + "bookings", { json: confirm(review) })).status).toBe(200);
    const current = await search(loser);
    expect(visible(current)).toBe(false);
    expect(JSON.stringify(current)).not.toContain(review.bookingId);
    expect((await loser(url + "bookings/" + review.bookingId)).status).toBe(404);
    const result = await winner(url + "holds", {
      json: { operation: "cancel", original: { id: review.bookingId, version: 1 }, simulateTimeout: false },
    });
    const cancel = required(((await result.json()) as DiningWorkspace).review);
    expect((await winner(url + "bookings", { json: confirm(cancel) })).status).toBe(200);
    expect(visible(await search(loser))).toBe(true);
  } finally {
    await t.close();
  }
}, 90000);
