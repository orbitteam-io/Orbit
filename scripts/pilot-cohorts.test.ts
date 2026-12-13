import { expect, test } from "bun:test";
import { pilotCohorts } from "./pilot-cohorts";

const key = (n: number) => n.toString(16).padStart(16, "0");
const at = (day: number) => new Date(Date.UTC(2026, 0, 1) + day * 86400000).toISOString();
const partner = key(999);
function sample() {
  let n = 0;
  const events: Record<string, unknown>[] = [];
  const add = (workspace: number, day: number, type: string, props: Record<string, unknown> = {}) => {
    const e: Record<string, unknown> = { id: key(++n), workspace: key(workspace), at: at(day), type, ...props };
    events.push(e);
    return e;
  };
  const enroll = (w: number, segment = "commercial") =>
    add(w, 0, "enrolled", { organization: key(w + 100), segment, consented: true });
  const deliver = (w: number, day: number, operator: number, assisted = false) =>
    add(w, day, "delivery.accepted", {
      delivery: key(n + 1000),
      operator: key(operator),
      assisted,
      baselineSeconds: 100,
      humanSeconds: 70,
      directCostCents: null,
    });
  const pay = (w: number, day: number = 3, months = 1, renewal = false) =>
    add(w, day, "subscription.paid", { invoice: key(n + 2000), cents: 4900 * months, months, renewal });
  const report = (day = 30) =>
    pilotCohorts({ cohort: key(300), asOf: at(day), partners: [partner, key(101)], events: [...events].reverse() });
  return { add, enroll, deliver, pay, report, events };
}
test("ten consenting teams at the precise week and purchase thresholds", () => {
  const s = sample();
  for (let w = 1; w <= 10; w++) {
    s.enroll(w);
    s.deliver(w, 1, 30, true);
    s.deliver(w, 7, w === 7 ? 30 : 31, w > 7);
    if (w <= 3) s.pay(w, 30);
  }
  s.deliver(1, 14, 32);
  const r = s.report().commercial;
  expect(r.week1Repeat).toEqual({ eligible: 10, pending: 0, hits: 6, rate: 0.6 });
  expect(r.week2Active.hits).toBe(1);
  expect(r.day30Purchase.rate).toBe(0.3);
  expect(r.medianReductionPercent).toBe(30);
  expect(r.assessment).toBe("hypothesis_met_repeat_cohort");
  expect(r.estimatedNetMrrCents).toBe(14700);
  expect(r.unknownCostDeliveries).toBe(21);
});
test("incomplete windows never become a conversion rate, tests and exemptions cannot inflate revenue", () => {
  const s = sample();
  for (const [index, segment] of ["commercial", "tester", "demo", "exempt"].entries()) {
    s.enroll(index + 1, segment);
    s.add(index + 1, 0.5, "referral.accepted", { partner });
    s.deliver(index + 1, 1, 7);
    s.pay(index + 1);
  }
  const r = s.report(4);
  expect(r.commercial.day30Purchase).toEqual({ eligible: 0, pending: 1, hits: 0, rate: null });
  expect(r.commercial.netCents).toBe(4900);
  expect(r.excluded.map((t) => t.withCharges)).toEqual([1, 1, 1]);
  expect(r.partners.find((p) => p.partner === partner)?.sales).toBe(1);
});
test("one primary partner, no duplicate credit or self-credit, no refunds or cancellations credited", () => {
  const s = sample();
  for (let w = 1; w <= 4; w++) {
    s.enroll(w);
    s.add(w, 0.1, "referral.accepted", { partner: key(w + 100) });
    const event = s.add(w, 0.2, "referral.accepted", { partner });
    s.events.push(event);
    s.add(w, 0.3, "referral.accepted", { partner });
    s.deliver(w, 1, 10);
    const invoice = s.pay(w, 3, w === 1 ? 12 : 1);
    if (w === 2) s.add(w, 4, "subscription.refunded", { invoice: invoice.invoice, cents: 1000 });
    if (w === 3) s.add(w, 4, "subscription.refunded", { invoice: invoice.invoice, cents: 4900 });
    if (w === 4) s.add(w, 5, "subscription.cancelled");
  }
  const r = s.report();
  expect(r.duplicateRetries).toBe(4);
  expect(r.commercial.refundsCents).toBe(5900);
  expect(r.commercial.day30Purchase.hits).toBe(1);
  expect(r.commercial.estimatedNetMrrCents).toBe(8800);
  expect(r.partners.find((p) => p.partner === partner)).toMatchObject({ activated: 4, sales: 1 });
  expect(r.partners.find((p) => p.partner === key(101))?.sales).toBe(0);
});
test("late purchases, renewals and expired coverage are separate", () => {
  const s = sample();
  s.enroll(1);
  s.pay(1, 31);
  s.pay(1, 59, 1, true);
  const r = s.report(100).commercial;
  expect(r.day30Purchase.hits).toBe(0);
  expect(r.renewed).toBe(1);
  expect(r.estimatedNetMrrCents).toBe(0);
});
test("no raw fields, invalid times, cross-workspace refunds or ambiguous event retries", () => {
  const s = sample();
  const person = s.enroll(1);
  s.events.push({ ...person, name: "synthetic" });
  expect(() => s.report()).toThrow();
  s.events.pop();
  s.events.push({ ...person, at: at(1) });
  expect(() => s.report()).toThrow();
  s.events.pop();
  s.events.push({ ...person, at: at(31) });
  expect(() => s.report()).toThrow();
  s.events.pop();
  const paid = s.pay(1);
  s.enroll(2);
  s.add(2, 4, "subscription.refunded", { invoice: paid.invoice, cents: 50 });
  expect(() => s.report()).toThrow();
});

test("exclude self, disputed and late referrals while counting a valid early introduction once", () => {
  const s = sample();
  for (let i = 1; i <= 4; i++) {
    s.enroll(i);
    s.deliver(i, 1, 8);
    s.pay(i, 0.5);
  }
  s.add(1, 0.1, "referral.accepted", { partner: key(101) });
  s.add(2, 0.1, "referral.accepted", { partner: key(101) });
  s.add(2, 0.1, "referral.accepted", { partner });
  s.add(3, 0.8, "referral.accepted", { partner });
  s.add(4, -1, "referral.accepted", { partner });
  s.add(4, 0.2, "referral.accepted", { partner: key(101) });
  const r = s.report();
  expect(r.partners.find((t) => t.partner === key(101))?.activated).toBe(0);
  expect(r.partners.find((t) => t.partner === partner)).toMatchObject({ activated: 1, sales: 1 });
  expect(r.commercial.ignoredReferrals).toBe(5);
});
test("late enrollments and missing comparisons prevent positive cohort decisions", () => {
  const s = sample();
  for (let i = 1; i <= 10; i++) {
    s.enroll(i);
    s.deliver(i, 1, 100, true);
    s.deliver(i, 2, 101, false);
    s.pay(i);
  }
  expect(s.report(29).commercial.assessment).toBe("incomplete_window");
  for (const e of s.events) if (e.workspace === key(3) && e.type === "delivery.accepted") e.baselineSeconds = null;
  const r = s.report().commercial;
  expect(r.assessment).toBe("missing_time_pairs");
  expect(r.pairedTeams).toBe(9);
});
