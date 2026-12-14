# Orbit Labs · Travel and shopping

Set `ORBIT_PILOT_FEATURES=commerce` in a test workspace and restart the server. The web app then offers a private, bilingual travel and shopping simulator to eligible workspace members. It uses synthetic inventory in memory and stores each scenario in the workspace's pilot records. It never reads a card, a vault, a real payment token, a customer profile or external inventory. Prices, tax and cancellation examples are fictional.

## Manual run

1. Choose a hotel in San Francisco, a one-way flight from Miami to San Francisco, or a travel backpack. Each category quotes two options. Use dates in the next 180 days, based on UTC. Flight displays use the departure and arrival zones. The hotel rate is per room per night. Product quotes include shipping.
2. Select a test condition, then compare offers. Review the final amount, taxes, fees, merchant, currency, itinerary or delivery time, stock and cancellation fee. Choosing an offer opens the review. Discarding it creates no order. Each quote is valid for three minutes.
3. Try a price change. After your first confirmation, the old and revised amounts appear side by side. Review the new terms and explicitly approve a second time. Merchant, currency, itinerary and cancellation fee changes also invalidate the first authorization. Insufficient stock blocks checkout.
4. Select an interruption and confirm. Refreshing the page retains the pending protocol. Check the original order to obtain a verified receipt. The interruption with rejection variant ends without a purchase. An interrupted response must never trigger automatic re-submission.
5. Review the cancellation fee and cancel an order. The cancellation preserves the payment record and leaves the refund outstanding. Confirm a separate simulated refund to create its own reference for the original total less the displayed fee.
6. Compare the workspace in another person's session. Private requests, receipts and approvals should stay with their creator.

## Server boundaries

The app uses GET and POST under `/api/app/organizations/{orgId}/master/commerce`. The server checks active membership and workspace status. Outside guests are ineligible. Only members allowed to approve actions in a workspace that can run work may start or change orders. Eligible members with read access can still reconcile the original protocol. A new membership after departure starts a fresh, independent simulation.

A locked, versioned record serializes changes per workspace and membership. The server recomputes the quote against category-specific test inventory. A synthetic approval token binds the user, workspace, membership date, offer revision, product terms and expiry. Only a server-side proof of the recorded outcome can resolve an uncertain request. Tokens are excluded from storage and audit details. Keep the signing secret stable during a pending test. A mismatched proof leaves the protocol blocked. The simulator holds up to 100 receipts per membership. Stock is scoped to each test scenario.

## Verification and limits

Run `bun test apps/server/test/master-commerce.test.ts apps/web/test/master-commerce.test.tsx` locally. The tests use fake quotes, isolated databases and browser components with synthetic responses. They check fresh approvals after changes, tenant and account boundaries, stale versions, retries, independent refund and cancellation, expiration and both confirmed and declined outcomes.

Connecting live suppliers requires a separately authorized integration for search, inventory, payment tokenization, external receipts, idempotency and reconciliation. No map, third-party checkout, merchant credentials, live payment method or paid reservation is provided by this pilot. Do not enable it as a production purchasing service.

## Offline walkthrough

Run `node scripts/commerce-offline/build.mjs ../Orbit-Viagens.html` from the project root to bundle the same Commerce React component and order reducer in one Portuguese HTML file. Verify the file with `node scripts/commerce-offline/verify.mjs ../Orbit-Viagens.html`. These commands need the workspace development dependencies. The resulting file needs only a modern browser with JavaScript enabled.

The standalone file replaces the request transport with an isolated in-memory sample session. It never opens a connection, accepts a real payment or retains data after reload. It has no authenticated server, identity enforcement or authoritative transaction proof. Its sample signing key exists only inside the active tab. Use the separate server test suite to verify authorization and database behavior.
