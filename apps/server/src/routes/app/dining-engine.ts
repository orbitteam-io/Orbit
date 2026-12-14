import { randomUUID } from "node:crypto";
import type {
  DiningOffer,
  DiningQuery,
  DiningReceipt,
  DiningReview,
  DiningSearch,
  DiningWorkspace,
} from "@cyryx-orbit/client/lib/dining";
import { NotFoundError } from "@cyryx-orbit/engine";
import {
  type CalendarCheck,
  conflict,
  type DiningProvider,
  digest,
  emptySandbox,
  type Proof,
  type SandboxState,
  type Scope,
  sandboxProvider,
} from "./dining-provider";

export { pacificTime } from "./dining-provider";

const minute = 60_000;
export type DiningLedger = {
  local?: { state: SandboxState; scope: Scope };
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

// Pure engine clients can supply an embedded sandbox. The HTTP adapter always uses
// the shared workspace inventory under lock instead of embedding it in a user's data.
function local(ledger: DiningLedger, scope?: Scope) {
  ledger.local ??= { state: emptySandbox(), scope: { orgId: "", userId: "" } };
  if (scope) ledger.local.scope = scope;
  return sandboxProvider(ledger.local.state, ledger.local.scope, true);
}
export function searchDining(
  ledger: DiningLedger,
  query: DiningQuery,
  now: number,
  busy?: CalendarCheck,
  adapter?: DiningProvider,
): DiningSearch {
  fresh(ledger);
  const search = (adapter ?? local(ledger)).search(query, now, busy);
  ledger.review = null;
  ledger.search = search;
  return search;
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
export function holdDining(
  ledger: DiningLedger,
  scope: Scope,
  input: ReviewRequest,
  now: number,
  adapter?: DiningProvider,
) {
  const port = adapter ?? local(ledger, scope);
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
    offer = port.reprice(search, venue, slot.time);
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
  const ready = { ...review, hash: digest([scope, review]) };
  port.hold(ready, now);
  ledger.review = ready;
  return ledger.review;
}
export function releaseDining(ledger: DiningLedger, actionId: string, adapter?: DiningProvider) {
  if (ledger.review && ledger.review.actionId !== actionId) conflict("stale");
  (adapter ?? local(ledger)).release(actionId);
  ledger.review = null;
}

type Approval = { actionId: string; hash: string; click: "CONFIRM"; termsAccepted: true };
/** This transaction is the only simulator dispatch point. No provider receives a network request.
 * The simulated provider writes its proof together with the consumed hold and pending operation.
 * A separate transaction reads that proof. A timeout or restart cannot dispatch a second time. */
export function beginDining(
  ledger: DiningLedger,
  scope: Scope,
  input: Approval,
  now: number,
  adapter?: DiningProvider,
) {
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
  const port = adapter ?? local(ledger, scope);
  if (operation !== "book") receiptOf(ledger, bookingId, version, now);
  if (operation !== "cancel") {
    const search = ledger.search;
    const venue = search?.venues.find((v) => v.id === offer.branchId);
    if (
      !search ||
      !venue ||
      search.expiresAt <= now ||
      digest(port.reprice(search, venue, offer.time)) !== digest(offer)
    )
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
  ledger.pending = { review, proof: port.dispatch(review, now) };
  ledger.review = null;
  ledger.search = null;
  return { submitted: true, verify: !review.simulateTimeout };
}
/** Read-only toward the provider. Raw messages and translated confirmation text are never proof. */
export function verifyDining(ledger: DiningLedger, actionId: string, now: number, adapter?: DiningProvider) {
  if (ledger.history.some((row) => row.review.actionId === actionId)) return false;
  const pending = ledger.pending;
  if (!pending || pending.review.actionId !== actionId) throw new NotFoundError();
  const { review, proof } = pending;
  const port = adapter ?? local(ledger);
  const confirmed = port.verify(review);
  if (!proof.code || digest(proof) !== digest(confirmed)) conflict("proof");
  port.acknowledge(actionId, review.bookingId);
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
