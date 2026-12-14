# Inbound event monitor pilot

The monitor accepts signed Linear changes and PagerDuty v3 incidents. Workspace administrators can review the last 50 accepted events. The pilot does not contact providers, fetch links, start agent work, evaluate semantic rules or send messages. Signing authenticates an event. It confers no permission to take an action.

## Enable a workspace

1. Add `monitor` to `ORBIT_PILOT_FEATURES`. Add `governance` for the administrator view. Restrict rollout with `ORBIT_PILOT_WORKSPACES`. An empty list admits nobody. Private mode blocks both endpoints.
2. Provision one HTTPS destination per installation at `POST /api/orbit-monitor/{id}`. Keep its signing secret in the server's secret store. The URL segment is an identifier and confers no access.
3. Set `ORBIT_MONITOR_INSTALLATIONS` to a JSON array of installation objects. Restart every server instance after changing it. An absent or malformed configuration disables all intake. Never paste a real signing secret into source control, a URL or client configuration.

| Installation field | Required value |
| --- | --- |
| `id` | Unique, opaque destination identifier of 1–128 letters, digits, hyphens or underscores |
| `orgId` | Orbit workspace UUID in lowercase |
| `provider` | `linear` or `pagerduty` |
| `organizationId`, `webhookId` | Linear only. Both UUIDs must match the signed payload |
| `serviceId` | PagerDuty only. Use a dedicated v3 subscription filtered to this service |
| `secret` | Unique signing secret from this webhook or subscription, 32–256 printable ASCII characters without spaces |
| `expiresAt` | UTC ISO 8601 expiry |
| `bindings` | Array of 1–200 objects with `actor`, `userId` and `memberSince` |

Map each provider user ID (`actor`) explicitly to the current Orbit member ID (`userId`). Use the UTC ISO timestamp of that membership's `organization_members.created_at` for `memberSince`, preserving milliseconds. A rejoined member needs a new binding. Do not map an email address, bot or integration. Configuration is capped at 100 installations and 65,536 characters. Duplicate installation IDs, provider scopes, signing secrets or duplicate actors within a binding list invalidate the configuration.

## Admission and replay policy

- [Linear webhooks](https://linear.app/developers/webhooks) support Issue and Comment changes for `create`, `update` and `remove`. Orbit checks the raw request against `Linear-Signature`, checks the signed `webhookTimestamp` within one minute either side of server time and validates the event and delivery headers. The deduplication key covers the scoped change type, subject, action time and actor. A changed delivery header or a later send time cannot bypass it.
- [PagerDuty v3 events](https://docs.pagerduty.com/developer/webhooks-overview) support incident triggers, acknowledgements, escalations, priority changes, reopenings and resolutions. Orbit checks the signed service and deduplicates on the signed event ID within that scope. It accepts any matching [v1 signature](https://docs.pagerduty.com/developer/verifying-webhook-signatures) during key rotation. As a local replay guard, Orbit rejects occurrences more than five minutes from server time, including delayed retries.
- Both providers require an HMAC-SHA256 over the original bytes, a mapped human actor and an active workspace. The server rechecks internal membership, account status, read permission and workspace standing inside the write transaction. Automated or unmapped events produce no receipt. Configure the subscription as narrowly as possible.
- Use JSON bodies up to 128 KiB. Accepted requests, ignored actors and duplicate retries return `204`. Disabled installations return `404`. Failed verification or authorization returns `403`. Intake is limited to 200 verified requests per installation per minute. Reads are limited to 80 per administrator per minute.

## Review and revoke

`GET /api/app/organizations/{orgId}/master/monitor` requires an authenticated internal administrator. The response contains enabled `providers` and newest-first `events`, each with `id`, `provider`, `kind`, `occurredAt`, `receivedAt` and `reference`. The same subject has a stable, opaque reference within its scope. The feed omits payloads, URLs, user identifiers, titles, notes, provider object IDs and secrets. Delivery does not depend on an Orbit browser cookie.

Remove a binding or installation and reload the configuration on every replica to stop admission and hide those receipts. Rotate the provider secret if compromised. Removing a configuration entry does not erase historical receipt rows. They live in the workspace’s `monitor` area and cascade on workspace deletion. The 50-event display limit is independent of retention.

Run `bun test --timeout 90000 apps/server/test/master-monitor.test.ts` to verify locally with generated credentials and synthetic events.
