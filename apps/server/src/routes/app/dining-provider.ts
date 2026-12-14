import { createHash, randomUUID } from "node:crypto";
import type {
  Conditions,
  DiningOffer,
  DiningQuery,
  DiningReceipt,
  DiningReview,
  DiningSearch,
  DiningVenue,
  Operation,
} from "@cyryx-orbit/client/lib/dining";
import { ConflictError, ForbiddenError, ValidationError } from "@cyryx-orbit/engine";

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
export type CalendarCheck = (at: number) => boolean;
export type Scope = { orgId: string; userId: string };
export type Proof = {
  actionId: string;
  bookingId: string;
  version: number;
  operation: Operation;
  offerHash: string;
  code: string;
  status: DiningReceipt["state"];
};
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
export function digest(value: unknown) {
  return createHash("sha256").update(canonical(value)).digest("hex");
}
export function conflict(code: string): never {
  throw new ConflictError("This reservation needs another review", `dining.${code}`);
}
function inventorySearch(
  unavailable: (branch: string, at: number) => boolean,
  query: DiningQuery,
  now: number,
  busy?: CalendarCheck,
): DiningSearch {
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
      const free = slots.filter((slot) => !unavailable(fixture.id, slot.at));
      if (busy) for (const slot of free) slot.busy = busy(slot.at);
      search.venues.push({
        ...v,
        open: localTime >= "17:00" && localTime < "22:00",
        slots: free,
        status:
          service === "call" || service === "uncovered" || service === "full"
            ? service
            : query.party > 8 || (slots.length > 0 && !free.length)
              ? "full"
              : slots.length
                ? "available"
                : "outside_window",
      });
    }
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
function expectedProof(review: DiningReview): Proof {
  return {
    actionId: review.actionId,
    bookingId: review.bookingId,
    version: review.version + 1,
    operation: review.operation,
    status: review.operation === "cancel" ? "cancelled" : "confirmed",
    code: `SIM-${review.bookingId}`,
    offerHash: digest(review.offer),
  };
}

/** A synchronous sandbox contract. All operations use only the supplied transaction snapshot.
 * External adapters must use a committed outbox and are intentionally unavailable here. */
export interface DiningProvider {
  readonly id: "orbit-simulator";
  readonly writable: boolean;
  search(query: DiningQuery, now: number, busy?: CalendarCheck): DiningSearch;
  reprice(search: DiningSearch, venue: DiningVenue, time: string): DiningOffer;
  hold(review: DiningReview, now: number): void;
  release(actionId: string): void;
  dispatch(review: DiningReview, now: number): Proof;
  verify(review: DiningReview): Proof;
  acknowledge(actionId: string, bookingId: string): void;
}
type Allocation = { owner: string; branch: string; at: number };
type Hold = Allocation & { actionId: string; hash: string; expiresAt: number; operation: Operation };
type Stored = Allocation & { proof: Proof; awaiting: boolean };
export type SandboxState = { version: 1; holds: Record<string, Hold>; reservations: Record<string, Stored> };
export const emptySandbox = (): SandboxState => ({ version: 1, holds: {}, reservations: {} });
export const actorOf = (scope: Scope) => digest([provider, scope.orgId, scope.userId]);

function requireOwner(scope: Scope, review: DiningReview) {
  const { hash, ...request } = review;
  if (review.offer.provider !== provider || hash !== digest([scope, request])) conflict("review");
}
function allocation(owner: string, review: DiningReview): Allocation {
  return { owner, branch: review.offer.branchId, at: review.offer.at };
}
function toHold(owner: string, review: DiningReview): Hold {
  return {
    ...allocation(owner, review),
    actionId: review.actionId,
    hash: review.hash,
    expiresAt: review.expiresAt,
    operation: review.operation,
  };
}

/** First-use projection for pre-upgrade simulator ledgers. Preserve duplicate legacy receipts,
 * including a new revision in transit. A new conflicting guest is still denied. */
export function importSimulation(
  state: SandboxState,
  scope: Scope,
  ledger: {
    review: DiningReview | null;
    history: { review: DiningReview; receipt: DiningReceipt }[];
    pending: { review: DiningReview; proof: Proof } | null;
  },
  now: number,
) {
  const owner = actorOf(scope);
  const latest = new Map(ledger.history.map((item) => [item.receipt.id, item]));
  for (const { review, receipt } of latest.values()) {
    if (receipt.state !== "confirmed" || receipt.offer.at <= now) continue;
    requireOwner(scope, review);
    const proof = expectedProof(review);
    if (
      proof.code !== receipt.code ||
      proof.version !== receipt.version ||
      proof.status !== receipt.state ||
      proof.bookingId !== receipt.id ||
      digest(receipt.offer) !== proof.offerHash
    )
      conflict("proof");
    state.reservations[receipt.id] = { ...allocation(owner, review), proof, awaiting: false };
  }
  const pending = ledger.pending;
  if (pending) {
    requireOwner(scope, pending.review);
    if (digest(pending.proof) !== digest(expectedProof(pending.review))) conflict("proof");
    state.reservations[pending.review.bookingId] = {
      ...allocation(owner, pending.review),
      proof: { ...pending.proof },
      awaiting: true,
    };
  }
  if (ledger.review && ledger.review.expiresAt > now) {
    requireOwner(scope, ledger.review);
    state.holds[owner] = toHold(owner, ledger.review);
  }
}

/** One synthetic table per branch and exact slot. No contact or raw selection is stored. */
export function sandboxProvider(state: SandboxState, scope: Scope, writable: boolean): DiningProvider {
  if (state.version !== 1) conflict("provider");
  const owner = actorOf(scope);
  const guard = (review: DiningReview, now: number) => {
    if (!writable) throw new ForbiddenError("Read-only dining simulator", "dining.read_only");
    requireOwner(scope, review);
    const { offer } = review;
    if (
      offer.provider !== provider ||
      offer.zone !== zone ||
      offer.at !== pacificTime(offer.date, offer.time) ||
      offer.cancelBefore !== offer.at - 30 * minute ||
      review.expiresAt <= now ||
      offer.cancelBefore <= now
    )
      conflict("expired");
    const venue = fixtures.find((f) => f.id === offer.branchId);
    if (
      venue?.service !== "inventory" ||
      !venue.times.includes(offer.time) ||
      venue.address !== offer.address ||
      offer.name !== venue.name + " · " + venue.branch ||
      !Number.isInteger(offer.party) ||
      offer.party < 1 ||
      offer.party > 8 ||
      (offer.patio && !venue.patio) ||
      (offer.accessible && !venue.accessible)
    )
      conflict("unavailable");
    if (
      conditionsOf(venue, offer.time) !== "standard" ||
      offer.conditions !== "standard" ||
      offer.currency !== "USD" ||
      offer.policy !== "simulator-v1" ||
      offer.dueCents !== 0 ||
      offer.guaranteeCents !== 0 ||
      offer.penaltyCents !== 0
    )
      conflict("payment");
    const current = state.reservations[review.bookingId];
    if (review.operation === "book") {
      if (current || review.version !== 0) conflict("stale");
    } else if (
      !current ||
      current.owner !== owner ||
      current.awaiting ||
      current.proof.status !== "confirmed" ||
      current.proof.version !== review.version ||
      current.branch !== offer.branchId ||
      current.at - 30 * minute <= now ||
      (review.operation === "cancel" && current.proof.offerHash !== digest(offer))
    )
      conflict("stale");
  };
  const cleanup = (now: number) => {
    for (const [id, hold] of Object.entries(state.holds)) if (hold.expiresAt <= now) delete state.holds[id];
    for (const [id, booking] of Object.entries(state.reservations))
      if (!booking.awaiting && booking.at <= now) delete state.reservations[id];
  };
  const taken = (branch: string, at: number) =>
    Object.values(state.holds).some(
      (h) => h.owner !== owner && h.operation !== "cancel" && h.branch === branch && h.at === at,
    ) ||
    Object.values(state.reservations).some(
      (b) => b.owner !== owner && b.proof.status === "confirmed" && b.branch === branch && b.at === at,
    );
  return {
    id: provider,
    writable,
    search(query, now, busy) {
      cleanup(now);
      const result = inventorySearch(taken, query, now, busy);
      delete state.holds[owner];
      return result;
    },
    reprice(search, venue, time) {
      if (search.provider !== provider || search.zone !== zone) conflict("provider");
      return quote(search, venue, time);
    },
    hold(review, now) {
      cleanup(now);
      guard(review, now);
      if (review.operation !== "cancel" && taken(review.offer.branchId, review.offer.at)) conflict("unavailable");
      state.holds[owner] = toHold(owner, review);
    },
    release(actionId) {
      const hold = state.holds[owner];
      if (hold && hold.actionId !== actionId) conflict("stale");
      delete state.holds[owner];
    },
    dispatch(review, now) {
      guard(review, now);
      const hold = state.holds[owner];
      if (!hold || digest(hold) !== digest(toHold(owner, review))) conflict("expired");
      const { offer, bookingId } = review;
      if (
        review.operation !== "cancel" &&
        (taken(offer.branchId, offer.at) ||
          Object.values(state.reservations).some(
            (b) =>
              b.proof.bookingId !== bookingId &&
              b.proof.status === "confirmed" &&
              b.branch === offer.branchId &&
              b.at === offer.at,
          ))
      )
        conflict("unavailable");
      const proof = expectedProof(review);
      state.reservations[bookingId] = { ...allocation(owner, review), proof, awaiting: true };
      delete state.holds[owner];
      return { ...proof };
    },
    verify(review) {
      requireOwner(scope, review);
      const record = state.reservations[review.bookingId];
      if (
        !record ||
        record.owner !== owner ||
        record.branch !== review.offer.branchId ||
        record.at !== review.offer.at ||
        digest(record.proof) !== digest(expectedProof(review))
      )
        conflict("proof");
      return { ...record.proof };
    },
    acknowledge(actionId, bookingId) {
      const entry = state.reservations[bookingId];
      if (!entry || entry.owner !== owner || entry.proof.actionId !== actionId) conflict("proof");
      if (entry.proof.status === "cancelled") delete state.reservations[bookingId];
      else entry.awaiting = false;
    },
  };
}
