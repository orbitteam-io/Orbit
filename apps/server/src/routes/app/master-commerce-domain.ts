/**
 * Synthetic inventory only. A provider sandbox never sees a name, address, real account or card.
 * Every offer is computed in minor units by the server. Only the test provider can change it.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { ConflictError, ValidationError } from "@cyryx-orbit/engine";
import { z } from "@hono/zod-openapi";

const scenario = z.enum([
  "normal",
  "price",
  "merchant",
  "currency",
  "itinerary",
  "terms",
  "sold-out",
  "timeout",
  "declined",
]);
const count = z.number().int().min(1).max(4);
const selector = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("hotel"), date: z.iso.date(), nights: z.number().int().min(1).max(14), quantity: count })
    .strict(),
  z.object({ kind: z.literal("flight"), date: z.iso.date(), quantity: count }).strict(),
  z.object({ kind: z.literal("product"), quantity: count }).strict(),
]);
const quoteRequest = z.object({ selection: selector, scenario }).strict();
const version = z.number().int().nonnegative();
const receiptAction = { id: z.uuid(), version };
export const commerceAction = z.discriminatedUnion("op", [
  z.object({ op: z.literal("quote"), version, request: quoteRequest }).strict(),
  z.object({ op: z.literal("select"), version, index: z.union([z.literal(0), z.literal(1)]) }).strict(),
  z.object({ op: z.literal("discard"), version }).strict(),
  z
    .object({
      op: z.literal("confirm"),
      ...receiptAction,
      token: z.string().regex(/^demo_[0-9a-f]{64}$/),
      approve: z.literal("CONFIRM_SIMULATION"),
    })
    .strict(),
  z.object({ op: z.literal("verify"), ...receiptAction }).strict(),
  z.object({ op: z.literal("cancel"), ...receiptAction, approve: z.literal("CANCEL_SIMULATION") }).strict(),
  z.object({ op: z.literal("refund"), ...receiptAction, approve: z.literal("REFUND_SIMULATION") }).strict(),
]);
const amount = z.number().int().nonnegative();
const offer = z.object({
  kind: z.enum(["hotel", "flight", "product"]),
  item: z.string(),
  merchant: z.string(),
  sku: z.string(),
  itinerary: z.string(),
  currency: z.enum(["USD", "CAD"]),
  quantity: count,
  units: amount,
  unitCents: amount,
  feeCents: amount,
  taxCents: amount,
  totalCents: amount,
  available: amount,
  cancellationFeeCents: amount,
});
const review = z.object({
  id: z.uuid(),
  expiresAt: amount,
  selected: offer,
  previous: offer.nullable(),
  index: z.number().int().min(0).max(1),
});
const pending = z.object({ id: z.uuid(), selected: offer, submittedAt: amount });
const receipt = pending.extend({
  code: z.string(),
  verifiedAt: amount,
  cancelledAt: amount.nullable(),
  refundedAt: amount.nullable(),
  refundCode: z.string().nullable(),
  refundedCents: amount,
});
const model = z.object({
  request: quoteRequest.nullable(),
  expiresAt: amount,
  offers: z.array(offer).max(2),
  review: review.nullable(),
  pending: pending.nullable(),
  receipts: z.array(receipt).max(100),
  notice: z.enum(["expired", "changed", "sold-out", "declined"]).nullable(),
});
// Private simulated supplier proof. Never serialize this journal to an API response.
const ledger = model.extend({
  providerResponse: z.object({ code: z.string().nullable(), proof: z.string().regex(/^[0-9a-f]{64}$/) }).nullable(),
});
export const commerceState = model
  .extend({
    version,
    simulated: z.literal(true),
    writes: z.boolean(),
    review: review.extend({ token: z.string() }).nullable(),
  })
  .openapi("CommerceSimulationState");

export type CommerceAction = z.infer<typeof commerceAction>;
type Offer = z.infer<typeof offer>;
type State = z.infer<typeof ledger>;
type Request = z.infer<typeof quoteRequest>;
type Choice = Request["selection"];
type Item = Omit<Offer, "currency" | "taxCents" | "totalCents" | "quantity">;
type Simulation = { orgId: string; owner: string; memberSince: string; key: Buffer };
const DAY = 86400000;
const TTL = 180000;
const dateAt = (when: number) => new Date(when).toISOString().slice(0, 10);
const stale = () => new ConflictError("Refresh the current simulation before continuing.", "commerce.stale");

// The source records, units and availability are specific to each adapter.
function hotel(choice: Extract<Choice, { kind: "hotel" }>, second: boolean): Item {
  return {
    kind: "hotel",
    sku: second ? "Bay-2" : "Bay-1",
    merchant: second ? "North Pier Demo" : "Vista Demo",
    itinerary:
      choice.date +
      " → " +
      dateAt(Date.parse(choice.date) + choice.nights * DAY) +
      " · San Francisco · America/Los_Angeles",
    item: second ? "North Pier / Studio" : "Vista / Queen",
    units: choice.quantity * choice.nights,
    unitCents: second ? 17800 : 15200,
    feeCents: second ? 0 : 2200 * choice.quantity,
    available: second ? 2 : 4,
    cancellationFeeCents: second ? 0 : 1800,
  };
}
function flight(choice: Extract<Choice, { kind: "flight" }>, second: boolean): Item {
  return {
    kind: "flight",
    sku: second ? "OS222" : "OS120",
    merchant: second ? "Nova Air Demo" : "Skyline Demo",
    itinerary:
      choice.date +
      (second ? " · MIA 15:00 → SFO 18:20" : " · MIA 09:00 → SFO 12:30") +
      " · America/New_York → America/Los_Angeles",
    item: second ? "OS222 / Flex" : "OS120 / Economy",
    units: choice.quantity,
    unitCents: second ? 26500 : 19800,
    feeCents: second ? 0 : 2500 * choice.quantity,
    available: second ? 4 : 3,
    cancellationFeeCents: second ? 0 : 3500 * choice.quantity,
  };
}
function goods(choice: Extract<Choice, { kind: "product" }>, second: boolean): Item {
  return {
    kind: "product",
    sku: second ? "SAND-24" : "INK-18",
    merchant: second ? "Trail Demo" : "Studio Demo",
    itinerary: second ? "48 h" : "96 h",
    item: second ? "Trail / Sand 24 L" : "Studio / Ink 18 L",
    units: choice.quantity,
    unitCents: second ? 8900 : 6300,
    feeCents: second ? 0 : 895,
    available: second ? 2 : 4,
    cancellationFeeCents: 0,
  };
}
function fromInventory(request: Request, index: number, revised: boolean): Offer {
  const c = request.selection;
  const second = index === 1;
  const item = c.kind === "hotel" ? hotel(c, second) : c.kind === "flight" ? flight(c, second) : goods(c, second);
  let currency: Offer["currency"] = "USD";
  if (revised)
    switch (request.scenario) {
      case "price":
        item.unitCents += 1200;
        break;
      case "merchant":
        item.merchant = "Replacement Demo";
        break;
      case "currency":
        currency = "CAD";
        break;
      case "itinerary":
        item.itinerary =
          c.kind === "product" ? "144 h" : item.itinerary.replace(c.date, dateAt(Date.parse(c.date) + DAY));
        if (c.kind === "hotel")
          item.itinerary =
            dateAt(Date.parse(c.date) + DAY) +
            " → " +
            dateAt(Date.parse(c.date) + (c.nights + 1) * DAY) +
            " · San Francisco · America/Los_Angeles";
        break;
      case "terms":
        item.cancellationFeeCents += 500;
        break;
      case "sold-out":
        item.available = 0;
        break;
    }
  const subtotal = item.unitCents * item.units;
  const taxCents = Math.round(subtotal * 0.08);
  return { ...item, quantity: c.quantity, currency, taxCents, totalCents: subtotal + taxCents + item.feeCents };
}
function canonical(item: Offer) {
  // JSONB may reorder object keys. Canonicalize through the same schema for every comparison.
  return JSON.stringify(offer.parse(item));
}
function token(scope: Simulation, row: z.infer<typeof review>) {
  const message = JSON.stringify([
    "orbit.demo.v1",
    scope.orgId,
    scope.owner,
    scope.memberSince,
    row.id,
    row.index,
    row.expiresAt,
    canonical(row.selected),
  ]);
  return "demo_" + createHmac("sha256", scope.key).update(message).digest("hex");
}
function validDate(request: Request, now: number) {
  const c = request.selection;
  if (c.kind === "product") return true;
  return c.date > dateAt(now) && c.date <= dateAt(now + 180 * DAY);
}
function clear(s: z.infer<typeof model>) {
  s.request = null;
  s.review = null;
  s.expiresAt = 0;
  s.offers = [];
}
export function emptyCommerce(): State {
  return {
    providerResponse: null,
    request: null,
    offers: [],
    review: null,
    expiresAt: 0,
    pending: null,
    receipts: [],
    notice: null,
  };
}

export function commerceView(
  data: unknown,
  rev: number,
  scope: Simulation,
  writes: boolean,
  now: number,
): z.infer<typeof commerceState> {
  const state = model.parse(data);
  if (state.request && (state.expiresAt <= now || !validDate(state.request, now))) {
    state.notice = "expired";
    clear(state);
  }
  return {
    ...state,
    version: rev,
    simulated: true,
    writes,
    review: state.review ? { ...state.review, token: writes ? token(scope, state.review) : "" } : null,
  };
}

// The pending provider response belongs to the same transaction as the dispatch.
// Verification retrieves the original outcome by protocol and never invokes a second purchase.
function outcome(scope: Simulation, p: z.infer<typeof pending>, code: string | null) {
  return createHmac("sha256", scope.key)
    .update(
      JSON.stringify([
        "orbit.demo.result.v1",
        scope.orgId,
        scope.owner,
        scope.memberSince,
        p.id,
        p.submittedAt,
        canonical(p.selected),
        code,
      ]),
    )
    .digest("hex");
}
function settle(s: State, now: number, scope: Simulation) {
  const p = s.pending;
  const response = s.providerResponse;
  if (!p || !response || !timingSafeEqual(Buffer.from(response.proof), Buffer.from(outcome(scope, p, response.code))))
    throw stale();
  s.providerResponse = null;
  s.pending = null;
  if (!response.code) {
    s.notice = "declined";
    return false;
  }
  s.receipts.unshift({
    ...p,
    code: response.code,
    verifiedAt: now,
    cancelledAt: null,
    refundedAt: null,
    refundCode: null,
    refundedCents: 0,
  });
  return true;
}
export function applyCommerce(data: unknown, rev: number, input: CommerceAction, scope: Simulation, now: number) {
  const state = ledger.parse(data);
  const result = (event?: string) => ({ state, event });
  if (input.op === "verify" || input.op === "confirm") {
    if (state.receipts.some((r) => r.id === input.id) || (input.op === "confirm" && state.pending?.id === input.id))
      return result();
  }
  if (state.pending && input.op !== "verify")
    throw new ConflictError("Check the existing protocol first.", "commerce.pending");
  if (input.version !== rev) throw stale();
  state.notice = null;
  if (input.op === "verify") {
    if (state.pending?.id !== input.id) throw stale();
    return result(settle(state, now, scope) ? "verified" : "declined");
  }
  if (input.op === "cancel" || input.op === "refund") {
    const r = state.receipts.find((x) => x.id === input.id);
    if (!r || state.review) throw stale();
    if (input.op === "cancel") {
      if (r.cancelledAt !== null) throw stale();
      r.cancelledAt = now;
      return result("cancelled");
    }
    if (r.cancelledAt === null || r.refundedAt !== null) throw stale();
    r.refundedCents = r.selected.totalCents - r.selected.cancellationFeeCents;
    r.refundedAt = now;
    r.refundCode = "SIM-REF-" + crypto.randomUUID();
    return result("refunded");
  }
  if (input.op === "discard") {
    clear(state);
    return result("discarded");
  }
  if (input.op === "quote") {
    if (state.request && (state.expiresAt <= now || !validDate(state.request, now))) clear(state);
    if (state.review) throw stale();
    if (!validDate(input.request, now)) throw new ValidationError("Choose one of the next 180 days.", "commerce.date");
    if (state.receipts.length >= 100) throw new ConflictError("Simulation history is full.", "commerce.capacity");
    state.request = input.request;
    state.expiresAt = now + TTL;
    state.offers = [0, 1].map((i) => fromInventory(input.request, i, false));
    return result("quoted");
  }
  const request = state.request;
  if (!request) throw stale();
  if (state.expiresAt <= now || !validDate(request, now)) {
    clear(state);
    state.notice = "expired";
    return result("expired");
  }
  if (input.op === "select") {
    const selected = state.offers[input.index];
    if (!selected || state.review || selected.available < selected.quantity) throw stale();
    state.review = {
      id: crypto.randomUUID(),
      selected,
      index: input.index,
      previous: null,
      expiresAt: state.expiresAt,
    };
    return result("reviewed");
  }
  const r = state.review;
  if (!r || r.id !== input.id || !timingSafeEqual(Buffer.from(token(scope, r)), Buffer.from(input.token)))
    throw stale();
  const latest = fromInventory(request, r.index, true);
  if (latest.available < latest.quantity) {
    clear(state);
    state.notice = "sold-out";
    return result("unavailable");
  }
  if (canonical(r.selected) !== canonical(latest)) {
    state.expiresAt = now + TTL;
    state.review = {
      id: crypto.randomUUID(),
      selected: latest,
      previous: r.selected,
      index: r.index,
      expiresAt: state.expiresAt,
    };
    state.offers = [];
    state.notice = "changed";
    return result("repriced");
  }
  state.pending = { id: r.id, selected: latest, submittedAt: now };
  const code = request.scenario === "declined" ? null : "SIM-" + crypto.randomUUID();
  state.providerResponse = { code, proof: outcome(scope, state.pending, code) };
  clear(state);
  if (request.scenario === "timeout" || request.scenario === "declined") return result("pending");
  settle(state, now, scope);
  return result("confirmed");
}
