import { createHash, randomUUID } from "node:crypto";
import type {
  Conditions,
  DiningOffer,
  DiningQuery,
  DiningReceipt,
  DiningReview,
  DiningSearch,
  DiningVenue,
  DiningWorkspace,
  Operation,
} from "@cyryx-orbit/client/lib/dining";
import { ConflictError, NotFoundError, ValidationError } from "@cyryx-orbit/engine";

// All data in this module is synthetic. No live provider, card, account, CRM, map or media endpoint.
const provider = "orbit-simulator";
const zone = "America/Los_Angeles";
const minute = 60_000;
const instant = new Intl.DateTimeFormat("sv-SE", {
  timeZone: zone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Resolve a wall-clock minute only if a single PST/PDT instant round-trips. Reject gaps and folds. */
export function pacificTime(day: string, time: string) {
  const base = Date.parse(`${day}T${time}:00Z`);
  const candidates = [7, 8]
    .map((offset) => base + offset * 60 * minute)
    .filter((at) => Number.isFinite(at) && instant.format(at) === `${day} ${time}`);
  if (candidates.length !== 1 || candidates[0] === undefined)
    throw new ValidationError("Choose a unique date and time in San Francisco", "dining.date");
  return candidates[0];
}

type Fixture = Omit<DiningVenue, "status" | "slots" | "open"> & {
  service: "inventory" | "full" | "call" | "uncovered" | "enquiry";
  times: string[];
};
const fixtures: Fixture[] = [
  {
    id: "harbor",
    name: "Luna",
    branch: "Harbor",
    address: "1 Demo Pier, San Francisco, CA",
    cuisine: "Italian",
    price: 2,
    accessible: true,
    patio: true,
    miles: 0.4,
    rating: 4.8,
    reviews: 128,
    coords: [68, 24],
    service: "inventory",
    times: ["17:45", "18:30", "19:00", "19:30", "20:00", "21:00"],
  },
  {
    id: "gardens",
    name: "Sumire",
    branch: "Gardens",
    address: "2 Sample Lane, San Francisco, CA",
    cuisine: "Japanese",
    price: 3,
    accessible: true,
    patio: false,
    miles: 0.7,
    rating: 4.7,
    reviews: 96,
    coords: [31, 45],
    service: "inventory",
    times: ["18:00", "18:45", "19:15", "19:45", "20:15"],
  },
  {
    id: "heights",
    name: "Luna",
    branch: "Heights",
    address: "3 Test Hill, San Francisco, CA",
    cuisine: "Italian",
    price: 3,
    accessible: false,
    patio: true,
    miles: 1.1,
    rating: 4.5,
    reviews: 73,
    coords: [48, 72],
    service: "inventory",
    times: ["18:15", "18:45", "19:30", "20:00", "20:45"],
  },
  {
    id: "market",
    name: "Rive",
    branch: "Market",
    address: "4 Pilot Walk, San Francisco, CA",
    cuisine: "French",
    price: 4,
    accessible: true,
    patio: true,
    miles: 1.3,
    rating: 4.6,
    reviews: 82,
    coords: [79, 47],
    service: "enquiry",
    times: ["18:30", "19:15", "20:00"],
  },
  {
    id: "park",
    name: "Basil",
    branch: "Park",
    address: "5 Sample Drive, San Francisco, CA",
    cuisine: "Thai",
    price: 2,
    accessible: true,
    patio: false,
    miles: 1.7,
    rating: 4.4,
    reviews: 99,
    coords: [15, 20],
    service: "full",
    times: [],
  },
  {
    id: "cove",
    name: "Helio",
    branch: "Cove",
    address: "6 Mock Court, San Francisco, CA",
    cuisine: "French",
    price: 4,
    accessible: false,
    patio: true,
    miles: 1.9,
    rating: 4.3,
    reviews: 88,
    coords: [66, 81],
    service: "call",
    times: [],
  },
  {
    id: "square",
    name: "Sora",
    branch: "Square",
    address: "7 Example Row, San Francisco, CA",
    cuisine: "Japanese",
    price: 3,
    accessible: true,
    patio: true,
    miles: 2.2,
    rating: 4.2,
    reviews: 75,
    coords: [18, 72],
    service: "uncovered",
    times: [],
  },
];
type CalendarCheck = (at: number) => boolean;
type Scope = { orgId: string; userId: string };
type Proof = {
  actionId: string;
  bookingId: string;
  version: number;
  operation: Operation;
  offerHash: string;
  code: string;
  status: DiningReceipt["state"];
};
export type DiningLedger = {
  search: DiningSearch | null;
  review: DiningReview | null;
  pending: { review: DiningReview; proof: Proof } | null;
  // Keep old proofs to recognize late replays even after a modification or cancellation.
  history: { review: DiningReview; receipt: DiningReceipt }[];
  calendar?: Record<string, { eventId: string; version: number; stamp: string }>;
};
export function emptyLedger(): DiningLedger {
  return { search: null, review: null, pending: null, history: [] };
}
export function visibleDining(ledger: DiningLedger, writes: boolean, now = Date.now()): DiningWorkspace {
  const receipts = new Map<string, DiningReceipt>();
  for (const { receipt } of ledger.history)
    receipts.set(receipt.id, { ...receipt, calendarVersion: ledger.calendar?.[receipt.id]?.version });
  const p = ledger.pending?.review;
  return {
    writes,
    receipts: [...receipts.values()].reverse(),
    review: ledger.review && ledger.review.expiresAt > now ? ledger.review : null,
    pending: p ? { actionId: p.actionId, bookingId: p.bookingId, operation: p.operation, offer: p.offer } : null,
  };
}
function conditionsOf(fixture: Fixture, time: string): Conditions {
  if (fixture.service === "enquiry") return "enquiry";
  if (fixture.id === "gardens" && time === "19:15") return "deposit";
  if (fixture.id === "heights" && time === "19:30") return "card";
  if (fixture.id === "heights" && time === "20:45") return "login";
  return "standard";
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
function digest(value: unknown) {
  return createHash("sha256").update(canonical(value)).digest("hex");
}
function conflict(code: string): never {
  throw new ConflictError("This reservation needs another review", `dining.${code}`);
}
function fresh(ledger: DiningLedger) {
  if (ledger.pending) conflict("pending");
}
function receiptOf(ledger: DiningLedger, id: string, version: number, now: number) {
  const receipt = [...ledger.history].reverse().find((row) => row.receipt.id === id)?.receipt;
  if (!receipt) throw new NotFoundError();
  if (receipt.state !== "confirmed" || receipt.version !== version) conflict("stale");
  if (receipt.offer.cancelBefore <= now) conflict("deadline");
  return receipt;
}

/** Simulator adapter. The provider holds a single selection per actor. Replacing or discarding the selection releases it. */
export function searchDining(
  ledger: DiningLedger,
  query: DiningQuery,
  now: number,
  busy?: CalendarCheck,
): DiningSearch {
  fresh(ledger);
  const requested = pacificTime(query.date, query.time);
  if (requested < now || requested - now > 90 * 86400_000)
    throw new ValidationError("Choose a future time within 90 days", "dining.range");
  const city = query.city.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  const supported = ["san francisco", "san francisco, ca", "sao francisco", "sf"].includes(city);
  const search: DiningSearch = {
    id: randomUUID(),
    provider,
    checkedAt: now,
    expiresAt: now + 3 * minute,
    zone,
    query,
    venues: [],
  };
  const localTime = instant.format(now).slice(-5);
  if (supported)
    for (const fixture of fixtures) {
      const { times, service, ...v } = fixture;
      if (v.price > query.maxPrice || (query.accessible && !v.accessible) || (query.patio && !v.patio)) continue;

      const slots = times
        .map((time) => ({
          id: randomUUID(),
          at: pacificTime(query.date, time),
          time,
          conditions: conditionsOf(fixture, time),
          busy: null as boolean | null,
        }))
        .filter(
          (slot) => slot.at > now + 30 * minute && Math.abs(slot.at - requested) <= 120 * minute && query.party <= 8,
        )
        .sort((a, b) => Math.abs(a.at - requested) - Math.abs(b.at - requested) || a.at - b.at);
      if (busy) for (const slot of slots) slot.busy = busy(slot.at);
      search.venues.push({
        ...v,
        open: localTime >= "17:00" && localTime < "22:00",
        slots,
        status:
          service === "call" || service === "uncovered" || service === "full"
            ? service
            : query.party > 8
              ? "full"
              : slots.length
                ? "available"
                : "outside_window",
      });
    }
  ledger.review = null;
  ledger.search = search;
  return search;
}
function quote(result: DiningSearch, venue: DiningVenue, time: string): DiningOffer {
  const fixture = fixtures.find((row) => row.id === venue.id);
  const selected = venue.slots.find((slot) => slot.time === time);
  if (!fixture || !selected || !fixture.times.includes(time)) conflict("unavailable");
  const conditions = conditionsOf(fixture, time);
  return {
    provider,
    branchId: fixture.id,
    name: `${fixture.name} · ${fixture.branch}`,
    address: fixture.address,
    zone,
    date: result.query.date,
    time,
    at: pacificTime(result.query.date, time),
    party: result.query.party,
    occasion: result.query.occasion,
    patio: result.query.patio,
    accessible: result.query.accessible,
    conditions,
    currency: "USD",
    dueCents: conditions === "deposit" ? 2500 : 0,
    guaranteeCents: 0,
    penaltyCents: 0,
    policy: "simulator-v1",
    cancelBefore: selected.at - 30 * minute,
    busy: selected.busy,
  };
}
type ReviewRequest =
  | {
      operation: "book" | "change";
      searchId: string;
      slotId: string;
      original?: { id: string; version: number };
      simulateTimeout: boolean;
    }
  | { operation: "cancel"; original: { id: string; version: number }; simulateTimeout: boolean };
export function holdDining(ledger: DiningLedger, scope: Scope, input: ReviewRequest, now: number) {
  fresh(ledger);
  const original = input.original ? receiptOf(ledger, input.original.id, input.original.version, now) : null;
  if ((input.operation === "book") === Boolean(original)) conflict("stale");
  let offer: DiningOffer;
  let expiresAt = now + 2 * minute;
  if (input.operation === "cancel") {
    if (!original) conflict("stale");
    offer = original.offer;
  } else {
    const search = ledger.search;
    if (!search || search.id !== input.searchId || search.expiresAt <= now) conflict("expired");
    const venue = search.venues.find((row) => row.slots.some((slot) => slot.id === input.slotId));
    const slot = venue?.slots.find((s) => s.id === input.slotId);
    if (!slot || !venue) conflict("unavailable");
    if (original && original.offer.branchId !== venue.id) conflict("branch");
    offer = quote(search, venue, slot.time);
    if (offer.conditions !== "standard") conflict(offer.conditions);
    expiresAt = Math.min(expiresAt, search.expiresAt);
  }
  expiresAt = Math.min(expiresAt, offer.cancelBefore, original?.offer.cancelBefore ?? Infinity);
  if (expiresAt <= now) conflict("expired");
  const review = {
    operation: input.operation,
    actionId: randomUUID(),
    bookingId: original?.id ?? randomUUID(),
    version: original?.version ?? 0,
    expiresAt,
    offer,
    simulateTimeout: input.simulateTimeout,
  };
  ledger.review = { ...review, hash: digest([scope, review]) };
  return ledger.review;
}
export function releaseDining(ledger: DiningLedger, actionId: string) {
  if (ledger.review && ledger.review.actionId !== actionId) conflict("stale");
  ledger.review = null;
}

type Approval = { actionId: string; hash: string; click: "CONFIRM"; termsAccepted: true };
function dispatchSimulator(review: DiningReview, previous?: DiningReceipt): Proof {
  return {
    actionId: review.actionId,
    bookingId: review.bookingId,
    version: review.version + 1,
    operation: review.operation,
    status: review.operation === "cancel" ? "cancelled" : "confirmed",
    code: previous?.code ?? `SIM-${review.bookingId}`,
    offerHash: digest(review.offer),
  };
}
/** This transaction is the only simulator dispatch point. No provider receives a network request.
 * The simulated provider writes its proof together with the consumed hold and pending operation.
 * A separate transaction reads that proof. A timeout or restart cannot dispatch a second time. */
export function beginDining(ledger: DiningLedger, scope: Scope, input: Approval, now: number) {
  const previous =
    ledger.history.find((row) => row.review.actionId === input.actionId)?.review ??
    (ledger.pending?.review.actionId === input.actionId ? ledger.pending.review : null);
  const review = previous ?? ledger.review;
  if (
    !review ||
    input.click !== "CONFIRM" ||
    input.termsAccepted !== true ||
    review.actionId !== input.actionId ||
    review.hash !== input.hash
  )
    conflict("review");
  const { hash, ...payload } = review;
  if (digest([scope, payload]) !== hash) conflict("review");
  if (previous) return { submitted: false, verify: false };
  fresh(ledger);
  if (review.expiresAt <= now) conflict("expired");
  const { offer, bookingId, version, operation } = review;
  const original = operation === "book" ? undefined : receiptOf(ledger, bookingId, version, now);
  if (operation !== "cancel") {
    const search = ledger.search;
    const venue = search?.venues.find((v) => v.id === offer.branchId);
    if (!search || !venue || search.expiresAt <= now || digest(quote(search, venue, offer.time)) !== digest(offer))
      conflict("changed");
    const latest = visibleDining(ledger, true, now).receipts;
    if (
      latest.some(
        (r) =>
          r.id !== bookingId &&
          r.state === "confirmed" &&
          r.offer.branchId === offer.branchId &&
          r.offer.at === offer.at,
      )
    )
      conflict("duplicate");
    if (ledger.history.length >= 100) conflict("limit");
  }
  if (
    offer.at <= now ||
    offer.conditions !== "standard" ||
    offer.dueCents !== 0 ||
    offer.guaranteeCents !== 0 ||
    offer.penaltyCents !== 0
  )
    conflict("payment");
  ledger.pending = { review, proof: dispatchSimulator(review, original) };
  ledger.review = null;
  ledger.search = null;
  return { submitted: true, verify: !review.simulateTimeout };
}
/** Read-only toward the provider. Raw messages and translated confirmation text are never proof. */
export function verifyDining(ledger: DiningLedger, actionId: string, now: number) {
  if (ledger.history.some((row) => row.review.actionId === actionId)) return false;
  const pending = ledger.pending;
  if (!pending || pending.review.actionId !== actionId) throw new NotFoundError();
  const { review, proof } = pending;
  const previous = [...ledger.history].reverse().find((row) => row.receipt.id === review.bookingId)?.receipt;
  if (!proof.code || digest(proof) !== digest(dispatchSimulator(review, previous))) conflict("proof");
  ledger.history.push({
    review,
    receipt: {
      id: review.bookingId,
      protocol: review.actionId,
      code: proof.code,
      offer: review.offer,
      state: proof.status,
      version: proof.version,
      verifiedAt: now,
    },
  });
  ledger.pending = null;
  return true;
}
