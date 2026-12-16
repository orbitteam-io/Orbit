# 0336. Cloud workspaces wait for their first payment

Accepted 2026-12-16. Extends 0079 and 0335.

Public registration creates an identity. A Cloud workspace starts on a payment hold with zero platform, connector, storage and upload allowances, even if the optional hold switch is off. The same rule applies to external machine provisioning with billing configured. Independent installations keep their existing configuration.

A durable first-payment marker survives administrative suspension and review. Migration 0430 marks existing payment holds. Restoring a workspace under review returns it to the payment hold while this marker remains. Only the trusted billing path can clear it when lifting that hold. Preserve operator token isolation and reconcile billing after an administrative hold ends.

The billing service must confirm payment for the subscription and plan before applying allowances and releasing the hold. A browser redirect, an active subscription alone, a trial and a zero-value initial invoice are insufficient. Cloud infrastructure also checks payment evidence independently. Test evidence must never authorize a real server.

Apply the migration before running the new server. Reconcile existing subscriptions against their provider before enabling provisioning. Verify the checkout and webhook in an isolated environment before opening traffic.

## Public registration and existing computers

The web and mobile clients use the server's registration permission. A pending private workspace link cannot preempt public onboarding. Explicit workspace links continue to require the correct account and server authorization. Opening the confirmation URL discards the cached account snapshot, then checks the live session. Signing up on iOS must not display purchase prompts or open the billing page.

The hosted deployment uses external provisioning. Existing host bindings may reconnect under the hosted configuration without allowing a new workspace to claim a host. Preserve existing managed workspaces during rollout and reconcile provider records separately. A signed payment event must resolve to the correct paid invoice and successful payment before provisioning. Never use the browser's return URL as proof.
