# Offline commercial pilot review

From the repository root, run `bun scripts/pilot-cohorts.ts cohort.json`. One local file goes in and one JSON report goes to stdout. There are no requests, database writes, rewards or payout instructions. Invalid input exits with status 1 without printing its content. Run `bun test scripts/pilot-cohorts.test.ts` for synthetic examples.

## Input

Provide one consenting cohort, with one representative workspace per organization, for a single commercial comparison. Include teams with no activity. Use validated exports from enrollment, human approvals, referral acceptance and settled subscription invoices. The CLI cannot verify consent or payment against the original platforms. Use opaque, stable, lowercase hexadecimal identifiers of 16–64 characters. Partner IDs share the organization namespace. Only referral acceptance can predate enrollment. All timestamps are UTC with exactly three fractional digits. Do not include names, email, prompts, media, documents, booking codes, raw credentials or free text.

```json
{
  "asOf": "2026-12-01T00:00:00.000Z",
  "cohort": "0000000000000100",
  "partners": [],
  "events": [
    {
      "id": "0000000000000001",
      "workspace": "0000000000000002",
      "at": "2026-11-01T00:00:00.000Z",
      "type": "enrolled",
      "organization": "0000000000000003",
      "segment": "commercial",
      "consented": true
    }
  ]
}
```

Every event requires `id`, `workspace`, `at` and `type`. The table lists all additional fields.

| Type | Required fields |
| --- | --- |
| enrolled | organization, segment (commercial, demo, tester or exempt), consented (true) |
| referral.accepted | partner from the approved partners list |
| delivery.accepted | delivery, operator, assisted (boolean), baselineSeconds, humanSeconds, directCostCents. Use null for unavailable measurements. |
| subscription.paid | invoice, positive integer `cents` in USD, months (1 or 12), renewal (false for the first payment, true thereafter) |
| subscription.refunded | invoice, positive integer `cents` in USD. Supply each actual partial or full refund with a distinct event ID. |
| subscription.cancelled | No extra fields. Supply the effective date. One subscription lifecycle per workspace. |

Use subscription amounts alone. Omit tax, implementation fees and third-party AI charges. Files are limited to 32 MiB and 100,000 events. Identical retries count once. Conflicting retries, duplicate invoices or deliveries, over-refunds, unknown fields and future events fail validation.

## Reading the results

- Activation means first approved delivery. The five-minute figure starts at enrollment. Repeat means a later approved delivery by a different operator without assistance by the end of day seven. Week two covers the next seven days. Each window reports eligible and pending teams separately. A null rate means no completed windows.
- Commercial assessment requires ten commercial teams and a full 30 days for each. The proposed thresholds are six successful week-one repeats, a 30% median human-time reduction and three purchases by day 30. Each team contributes one percentage from the totals of its matched week-one measurements. Missing pairs for any team prevent a positive assessment. Repeat a successful result in a fresh cohort.
- The 30-day conversion excludes initial invoices with any refund known at cutoff and cancellations effective by day 30. Net receipts subtract refunds. Estimated net monthly recurring revenue uses the latest net invoice divided by its term while paid coverage remains active. Coverage extends by calendar months, clamped to month end. Cancellations remove current recurring revenue. This estimate excludes prorations, plan changes and reactivation.
- Only the earliest approved, non-self referral accepted by both first delivery and first payment can receive attribution. A tie between partners yields no attribution. A sale requires an approved delivery and a paid, non-cancelled subscription without any refund. Partner sale counts cover all observed time, separate from day-30 conversion. Zero-sale partners remain visible. Demo, tester and exempt teams are counted separately and never contribute to commercial metrics.
