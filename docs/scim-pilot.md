# Orbit directory pilot

This pilot supports a subset of [SCIM Users and Groups](https://www.rfc-editor.org/rfc/rfc7643.html) and the [SCIM 2.0 protocol](https://www.rfc-editor.org/rfc/rfc7644.html). It manages one workspace membership per preapproved identity. Account creation, password changes, enterprise sign-in and remote role assignment are outside its scope.

## Activation

1. Use a test workspace with migration 0402 applied. Leave the endpoint disabled outside the pilot. Require HTTPS from the directory through the trusted edge and disable request body, authorization header and query logging at the edge. A search filter can contain a person's email.
2. Add `scim` to `ORBIT_PILOT_FEATURES`. Restrict `ORBIT_PILOT_WORKSPACES` to the test workspace. Private mode refuses this integration. Production also refuses a public URL without HTTPS.
3. Store a fresh, high-entropy, installation-specific bearer in the directory's secret store. The operator supplies only its lowercase SHA-256 fingerprint in `ORBIT_SCIM_INSTALLATIONS`. Keep this variable private too. The value is a JSON array, limited to 65,536 characters. The placeholder below is intentionally invalid.
4. Restart the service. Use `/api/scim/v2/{installation}/` under the configured public origin. Send a Bearer authorization header on every request. Browser sessions grant no SCIM rights. Set the content type to `application/scim+json`. Requests are limited to 32 KiB and 240 authenticated calls per workspace per minute.

```json
[
  {
    "id": "lab",
    "orgId": "<workspace UUID>",
    "ownerId": "<verified active Orbit workspace owner ID>",
    "tokenSha256": "<64 lowercase hexadecimal characters>",
    "expiresAt": "<UTC timestamp ending in Z>",
    "bindings": [
      {
        "externalId": "<stable directory object ID>",
        "userId": "<verified Orbit user ID>"
      }
    ],
    "groupIds": ["<approved custom role UUID>"]
  }
]
```

Use one installation per workspace. IDs and token fingerprints must be unique. Duplicate mappings, missing keys, invalid values or a binding to the accountable owner invalidate the configuration. Up to 500 approved identity pairs and 100 role IDs fit in one installation, subject to the overall size limit. The server checks owner authority and expiry on each request. Keep the installation ID stable when rotating a fingerprint.

## Supported operations

| Path | Behavior |
| --- | --- |
| GET ServiceProviderConfig | Advertises the limited service. |
| GET Users and GET Users/{id} | Returns only managed identities still in the approved binding set. IDs are opaque SCIM UUIDs. |
| POST Users | Requires the core User schema, stable externalId and a userName equal to the verified account email. Initial status must be active. The endpoint can adopt an approved ordinary employee or grant a new base membership, subject to workspace limits. It rejects outside collaborators, owners and administrative grants. It never changes a person's global profile or password. |
| PATCH Users/{id} | Accepts one PatchOp replace of active. A second deactivation produces no second removal. Current-version reactivation restores the base membership only. |
| DELETE Users/{id} | Revokes the managed membership and retires the directory record. A later query or delete receives 404. A tombstone prevents stale creation from reusing the retired external ID. |
| GET Groups and GET Groups/{id} | Read-only projection of explicitly approved custom roles, limited to active managed users. New role grants require local administration. |

Collections accept startIndex and count, with a limit of 100 per page, plus one equality filter on id, userName or externalId for Users and id or displayName for Groups. Other filters fail. PUT, bulk updates, schema discovery and remote group mutation are unavailable. Error bodies do not reflect submitted attributes.

## Removal and recovery

The handler uses the workspace membership lock, ordinary membership removal and the directory record in one transaction. It publishes events after commit. The workspace's application grants and tokens are revoked, direct outstanding invitations for the same address are retired, and open clients receive a membership revocation. The authorization check on the next workspace request rejects an existing session. Message history is preserved for the remaining authorized team. A global sign-in and unrelated workspaces remain available.

Read the resource first and send its ETag in If-Match on changes. A stale version receives 412. Reactivation always requires the current version. After recovery, later changes require the current version too. Old tokens stay revoked. A member promoted to owner is protected. A later independent local membership is protected by checking the membership creation timestamp. A conflict requires the workspace owner to reconcile the memberships.

For a permanent departure, remove access before removing the binding from configuration. Removing a binding, disabling the flag or expiring a directory credential stops synchronization and does not offboard a person. Reconcile the workspace membership roster separately. New owner-approved invitations and separate routes for joining remain possible. This pilot does not enforce an enterprise-wide identity ban. Disabling access at upstream providers, revoking independent credentials and clearing previously downloaded content remain separate responsibilities.

An inactive record retains the approved username, external identity and account binding. DELETE replaces profile data with a fingerprint of the retired external ID. The Orbit user ID remains associated with the tombstone. Restrict access to the database and review retention before production use. The directory audit records the authorizing owner, operation, installation ID, resource ID and revision. Existing membership-removal and invitation logs follow their ordinary retention rules.

## Federation still required

Keep social login, directory provisioning and enterprise authentication separate. For a future corporate OIDC pilot, approve and pin a tenant-specific issuer, discovery metadata and signing keys, expected audience and authorized client, redirect URI and subject mapping. Require signature and time validation, state, nonce and PKCE, and reject any missing verification metadata. Bind the verified issuer and subject to an approved Orbit identity. An email match alone must never link an account or confer workspace rights. Verify current membership at the workspace boundary on every request. Where a workspace requires enterprise authentication, enforce that policy against all sign-in methods and existing sessions, with a separately audited owner recovery path.

The installed Better Auth [generic OAuth integration](https://better-auth.com/docs/plugins/generic-oauth) is a candidate for a single controlled issuer. Multi-tenant federation and SAML need separate evaluation. Neither an OIDC provider nor a live directory has been connected. No existing login behavior was changed.

## Local verification

Run `bun test apps/server/test/master-scim.test.ts` from the repository root. The test uses a disposable database, local HTTP handlers and a synthetic sign-in provider. It exercises repeated events, inactive and restored accounts, workspace isolation, role escalation refusal, old-token rejection through MCP, private history after fresh sign-in, direct invitation invalidation and group visibility. Real IdP interoperability, network transport, multi-process delivery, SSO enforcement and end-to-end WebSocket disconnection require separate validation.
