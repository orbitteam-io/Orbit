/** Offline only. One consenting team/workspace per organization per evaluated cohort. */
import { readFileSync, statSync } from "node:fs";
import { z } from "zod";

const key = z.string().regex(/^[0-9a-f]{16,64}$/);
const instant = z.iso.datetime({ precision: 3 });
const amount = z.number().int().positive().max(1_000_000_000);
const base = { id: key, workspace: key, at: instant };
const segment = z.enum(["commercial", "tester", "demo", "exempt"]);
const event = z.discriminatedUnion("type", [
  z.strictObject({ ...base, type: z.literal("enrolled"), organization: key, segment, consented: z.literal(true) }),
  z.strictObject({ ...base, type: z.literal("referral.accepted"), partner: key }),
  z.strictObject({
    ...base,
    type: z.literal("delivery.accepted"),
    delivery: key,
    operator: key,
    assisted: z.boolean(),
    baselineSeconds: z.number().min(0.001).max(864000).nullable(),
    humanSeconds: z.number().nonnegative().max(864000).nullable(),
    directCostCents: z.number().int().min(0).max(1_000_000_000).nullable(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("subscription.paid"),
    invoice: key,
    cents: amount,
    months: z.union([z.literal(1), z.literal(12)]),
    renewal: z.boolean(),
  }),
  z.strictObject({ ...base, type: z.literal("subscription.refunded"), invoice: key, cents: amount }),
  z.strictObject({ ...base, type: z.literal("subscription.cancelled") }),
]);
const payload = z.strictObject({
  asOf: instant,
  cohort: key,
  partners: z.array(key).max(10000),
  events: z.array(event).min(1).max(100000),
});
type Event = z.infer<typeof event>;
const day = 86400000;
const median = (values: number[]) => {
  const sorted = values.slice().sort((a, b) => a - b);
  if (!sorted.length) return null;
  const n = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[n] as number) : ((sorted[n - 1] as number) + (sorted[n] as number)) / 2;
};
const reject = (reason: string): never => {
  throw new Error(reason);
};
function evaluate(workspaceEvents: Event[], asOf: number, partners: Set<string>) {
  const start = workspaceEvents.filter((e) => e.type === "enrolled");
  const team = start[0];
  if (start.length !== 1 || !team) return reject("Each workspace requires one enrollment");
  const enrolled = Date.parse(team.at);
  if (workspaceEvents.some((e) => e.type !== "referral.accepted" && Date.parse(e.at) < enrolled))
    return reject("Event before enrollment");
  const age = asOf - enrolled;
  const deliveries = workspaceEvents.filter((e) => e.type === "delivery.accepted");
  const first = deliveries[0];
  const invoices = workspaceEvents.filter((e) => e.type === "subscription.paid");
  const refunds = new Map<string, number>();
  const charges = new Map(invoices.map((e) => [e.invoice, e]));
  const cancellations = workspaceEvents.filter((e) => e.type === "subscription.cancelled");
  if (cancellations.length > 1) return reject("At most one cancellation per subscription");
  const cancelled = cancellations[0];
  const purchase = invoices[0];
  if (cancelled && (!purchase || cancelled.at < purchase.at)) return reject("Cancellation without a prior purchase");
  let paidThrough = 0;
  for (const [i, charge] of invoices.entries()) {
    const expectedRenewal = i > 0;
    if (charge.renewal !== expectedRenewal || (cancelled && charge.at >= cancelled.at))
      return reject("Inconsistent subscription lifecycle");
    // Calendar months in UTC, clamped to the month's last day. A prepaid renewal extends existing coverage.
    const until = new Date(Math.max(paidThrough, Date.parse(charge.at)));
    const billingDay = until.getUTCDate();
    until.setUTCDate(1);
    until.setUTCMonth(until.getUTCMonth() + charge.months);
    const end = new Date(until);
    end.setUTCMonth(end.getUTCMonth() + 1);
    end.setUTCDate(0);
    until.setUTCDate(Math.min(billingDay, end.getUTCDate()));
    paidThrough = until.getTime();
  }
  for (const refund of workspaceEvents.filter((e) => e.type === "subscription.refunded")) {
    const charge = charges.get(refund.invoice);
    const sum = (refunds.get(refund.invoice) ?? 0) + refund.cents;
    if (!charge || charge.at > refund.at || sum > charge.cents) return reject("Invalid refund");
    refunds.set(refund.invoice, sum);
  }
  const referrals = workspaceEvents.filter((e) => e.type === "referral.accepted");
  const valid = referrals.filter(
    (e) =>
      partners.has(e.partner) &&
      e.partner !== team.organization &&
      first &&
      e.at <= first.at &&
      (!purchase || e.at <= purchase.at),
  );
  const owner = valid[0];
  const conflict = owner && valid.some((e) => e.at === owner.at && e.partner !== owner.partner);
  const partner = conflict ? undefined : owner?.partner;
  const week1 = deliveries.filter((e) => Date.parse(e.at) - enrolled <= 7 * day);
  const week2 = deliveries.filter(
    (e) => Date.parse(e.at) - enrolled > 7 * day && Date.parse(e.at) - enrolled <= 14 * day,
  );
  const repeated = week1.some((e) => !e.assisted && e.operator !== first?.operator && first && e.at > first.at);
  const paired = week1.filter((e) => e.humanSeconds !== null && e.baselineSeconds !== null);
  const baseline = paired.reduce((n, e) => n + (e.baselineSeconds ?? 0), 0);
  const human = paired.reduce((n, e) => n + (e.humanSeconds ?? 0), 0);
  const reduction = baseline > 0 ? (100 * (baseline - human)) / baseline : null;
  const net = (e: (typeof invoices)[number]) => e.cents - (refunds.get(e.invoice) ?? 0);
  const active = !!purchase && !cancelled && paidThrough > asOf;
  const latest = invoices.at(-1);
  const converted =
    !!purchase &&
    Date.parse(purchase.at) - enrolled <= 30 * day &&
    !refunds.has(purchase.invoice) &&
    (!cancelled || Date.parse(cancelled.at) - enrolled > 30 * day);
  return {
    segment: team.segment,
    age,
    active: active && !!latest && net(latest) > 0,
    operatorCount: new Set(deliveries.map((e) => e.operator)).size,
    approved: deliveries.length,
    assisted: deliveries.filter((e) => e.assisted).length,
    activated: !!first,
    withinFiveMinutes: !!first && Date.parse(first.at) - enrolled <= 300000,
    week1: week1.length,
    week2: week2.length,
    repeated,
    reduction,
    costUnknown: deliveries.filter((e) => e.directCostCents === null).length,
    knownCostCents: deliveries.reduce((n, e) => n + (e.directCostCents ?? 0), 0),
    cancelled: !!cancelled,
    converted,
    renewed: invoices.some((e) => e.renewal && !refunds.has(e.invoice)),
    partner,
    ignoredReferrals: referrals.length - (partner ? 1 : 0),
    partnerSale: !!partner && !!purchase && !cancelled && refunds.size === 0,
    grossCents: invoices.reduce((n, e) => n + e.cents, 0),
    refundsCents: [...refunds.values()].reduce((n, c) => n + c, 0),
    netCents: invoices.reduce((n, e) => n + net(e), 0),
    monthlyCents: active && latest ? net(latest) / latest.months : 0,
  };
}
type Team = ReturnType<typeof evaluate>;
function summary(teams: Team[]) {
  const count = (f: (t: Team) => boolean) => teams.filter(f).length;
  const sum = (f: (t: Team) => number) => teams.reduce((n, t) => n + f(t), 0);
  const window = (days: number, test: (team: Team) => boolean) => {
    const eligible = count((t) => t.age >= days * day);
    const hits = count((t) => t.age >= days * day && test(t));
    return { eligible, pending: teams.length - eligible, hits, rate: eligible ? hits / eligible : null };
  };
  const week1Repeat = window(7, (t) => t.repeated);
  const day30Purchase = window(30, (t) => t.converted);
  const reductions = teams.flatMap((t) => (t.age >= 7 * day && t.reduction !== null ? [t.reduction] : []));
  const medianReductionPercent = median(reductions);
  const assessment =
    teams.length !== 10
      ? "requires_10_teams"
      : day30Purchase.pending
        ? "incomplete_window"
        : medianReductionPercent === null || reductions.length !== 10
          ? "missing_time_pairs"
          : week1Repeat.hits >= 6 && medianReductionPercent >= 30 && day30Purchase.hits >= 3
            ? "hypothesis_met_repeat_cohort"
            : "below_hypothesis";
  return {
    teams: teams.length,
    activated: count((t) => t.activated),
    firstWithinFiveMinutes: count((t) => t.withinFiveMinutes),
    twoOperators: count((t) => t.operatorCount >= 2),
    approved: sum((t) => t.approved),
    assisted: sum((t) => t.assisted),
    unassisted: sum((t) => t.approved - t.assisted),
    week1Active: window(7, (t) => t.week1 > 0),
    week1Repeat,
    week2Active: window(14, (t) => t.week2 > 0),
    bothWeeks: window(14, (t) => t.week1 > 0 && t.week2 > 0),
    day30Purchase,
    medianReductionPercent,
    pairedTeams: reductions.length,
    activeSubscriptions: count((t) => t.active),
    cancelled: count((t) => t.cancelled),
    renewed: count((t) => t.renewed),
    grossCents: sum((t) => t.grossCents),
    refundsCents: sum((t) => t.refundsCents),
    netCents: sum((t) => t.netCents),
    estimatedNetMrrCents: Math.round(sum((t) => t.monthlyCents)),
    knownDeliveryCostCents: sum((t) => t.knownCostCents),
    unknownCostDeliveries: sum((t) => t.costUnknown),
    ignoredReferrals: sum((t) => t.ignoredReferrals),
    assessment,
  };
}

export function pilotCohorts(raw: unknown) {
  const parsed = payload.safeParse(raw);
  if (!parsed.success) return reject("Invalid report format. Check the pseudonymous schema.");
  const { asOf, cohort, partners, events } = parsed.data;
  const unique = new Map<string, string>(),
    organizations = new Set<string>(),
    invoices = new Set<string>(),
    deliveries = new Set<string>();
  const grouped = new Map<string, Event[]>();
  let retries = 0;
  for (const item of events) {
    if (item.at > asOf) return reject("Event after cutoff");
    const fingerprint = JSON.stringify(item);
    if (unique.has(item.id)) {
      if (unique.get(item.id) !== fingerprint) return reject("Conflicting event identifiers");
      retries++;
      continue;
    }
    unique.set(item.id, fingerprint);
    if (item.type === "enrolled") {
      if (organizations.has(item.organization)) return reject("Repeated organization in cohort");
      organizations.add(item.organization);
    }
    if (item.type === "subscription.paid") {
      if (invoices.has(item.invoice)) return reject("Duplicate invoice");
      invoices.add(item.invoice);
    }
    if (item.type === "delivery.accepted") {
      if (deliveries.has(item.delivery)) return reject("Duplicate approved delivery");
      deliveries.add(item.delivery);
    }
    const batch = grouped.get(item.workspace) ?? [];
    batch.push(item);
    grouped.set(item.workspace, batch);
  }
  const allowed = new Set(partners);
  const teams = [...grouped.values()].map((batch) =>
    evaluate(
      batch.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)),
      Date.parse(asOf),
      allowed,
    ),
  );
  const commercial = teams.filter((t) => t.segment === "commercial");
  const byPartner = new Map<string, Team[]>();
  for (const team of commercial) {
    if (!team.partner) continue;
    const rows = byPartner.get(team.partner) ?? [];
    rows.push(team);
    byPartner.set(team.partner, rows);
  }
  return {
    cohort,
    asOf,
    currency: "USD",
    duplicateRetries: retries,
    commercial: summary(commercial),
    excluded: ["tester", "demo", "exempt"].map((segment) => {
      const rows = teams.filter((t) => t.segment === segment);
      return {
        segment,
        teams: rows.length,
        activated: rows.filter((t) => t.activated).length,
        withCharges: rows.filter((t) => t.grossCents > 0).length,
      };
    }),
    partners: [...allowed].sort().map((partner) => {
      const rows = byPartner.get(partner) ?? [];
      return {
        partner,
        activated: rows.length,
        repeatWeek1: rows.filter((t) => t.age >= 7 * day && t.repeated).length,
        sales: rows.filter((t) => t.partnerSale).length,
        renewals: rows.filter((t) => t.partnerSale && t.renewed).length,
      };
    }),
  };
}

if (import.meta.main) {
  try {
    const path = Bun.argv[2];
    if (!path || Bun.argv.length !== 3 || /^(?:[a-z]+:\/\/|[\\/]{2})/i.test(path))
      reject("Expected one local JSON file");
    const info = statSync(path as string);
    if (!info.isFile() || info.size > 32 * 1024 * 1024) reject("Input must be a local file under 32 MiB");
    const raw = JSON.parse(readFileSync(path as string, "utf8").replace(/^\uFEFF/, ""));
    console.log(JSON.stringify(pilotCohorts(raw), null, 2));
  } catch {
    console.error("Invalid pilot input. See docs/pilot-cohorts.md. No report produced.");
    process.exitCode = 1;
  }
}
