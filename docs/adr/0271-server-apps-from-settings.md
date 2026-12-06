# 0271. The server's own apps at the services people sign in to, turned on from Settings

- Status: Accepted (built: the store, its routes, the card and guide on the web and the phone)
- Date: 2026-12-02
- Amends: ADR 0170 (a social service "turns on when its variables are set, in the server's environment only")
- Code: `packages/engine/src/connectors/server-apps.ts` (`createServerApps`, `liveOAuthApps`, `SERVER_APP_IDS`, `deleteServerApps`), `packages/db/src/schema/instance-secrets.ts`, `apps/server/src/engine.ts`, `apps/server/src/routes/app/server-apps.ts`, `apps/server/src/routes/app/oauth-apps.ts`, `packages/client/src/lib/server-apps.ts` (`SERVER_APP_GUIDES`), `apps/web/src/components/ServerAppsPanel.tsx`, `apps/mobile/src/features/connectors/ServerApps.tsx`

## Context

X, TikTok, Threads and Meta Ads sign a workspace in through an app the server's owner registers with the vendor, and GitHub, GitLab, Bitbucket, Linear and Sentry offer "Sign in" instead of a pasted key the same way. Each app was two or three `CONNECTOR_*` variables in the server's environment. An owner who set the server up with the installer never opens that file: the services read as unavailable, and an agent asked to connect one could only say so. Finding where a vendor makes the app, and which address it must call back, was left to a document.

## Decision

1. **An app comes from its variables, else from what the owner saved in Settings.** The environment wins: that app then shows read-only, and saving or removing it answers 409 `connector_app_env`. Nine services take one (`SERVER_APP_IDS`). A new one is a line there, its guide and its variables.
2. **Stored like the Gyro key (ADR 0073 §2).** One row of `instance_secrets`, named `connector_apps`, holds every saved app as one sealed JSON (ADR 0007's envelope encryption, bound to `instance-secret|connector_apps`). No route returns a secret and no log prints one. A client id's last 4 characters are shown. The row travels with backups and opens only with the same `ORBIT_SECRET`: one that doesn't open reads as nothing saved, the card says so, and saving again replaces it.
3. **Read on every call.** `liveOAuthApps` gives the connect flow, the catalog and the agents' tools the apps as they are now, so a saved app works without a restart. The server reads the row before it serves, and each process reads it again every 60 s, so a second replica sees a change within that.
4. **Checked for shape, not with the vendor.** An id, a secret and Meta's configuration id are printable ASCII with no spaces, up to 500 characters (422 `connector_app_invalid` otherwise): a pasted curly quote or a line break would fail later as the vendor's outage. No vendor has a call that proves a client secret without a person's sign-in, so the first sign-in is the proof, and its error is the vendor's own.
5. **`/api/app/server-apps`** (`GET`, `PUT …/{id}`, `DELETE …/{id}`) answers only the installation's pinned owner on a self-hosted server: 404 to anyone else and on Orbit Cloud, whose apps are in its environment. 20 writes a minute per person. Every save and removal writes one audit row in each organization (`connector_app.saved`, `connector_app.removed`, the service and the client id's last 4), since every workspace's sign-ins to that service then go through that app.
6. **The saved apps go with the owner's account** (`deleteServerApps` in `deleteAccount`), as the Gyro key does (ADR 0073 §7): nobody would be left who could remove them. Connections already made keep their own tokens. Renewing one needs the app, so it asks to sign in again once an app is there.
7. **The card is a guide.** Settings › Connectors lists the nine services with On or Off. Turning one on is three steps in one dialog: a button that opens the vendor's own page for a new app (GitHub's opens with the name, the address and the callback already filled in), the callback address to copy, and the two values to paste. The vendor's field names are the vendor's own words, in every language. Removing asks first and says that connections already made stop renewing.
8. **An agent says where.** Asked to connect one of these services while it is off, `offer_connect_app` and `find_tools` answer with the place its owner turns it on (`turnOnAdvice`: Settings › Connectors and MCPs › Sign-ins this server offers › the service › Turn on), in place of "not available on this installation". A service that takes no app of the server's keeps the old answer.

## Consequences

- An owner turns a sign-in on in a minute, without a restart or a file.
- The environment stays the way in for operators and for a server whose owner account is gone.
- A vendor's review (Meta, TikTok) is still the vendor's: the card turns the sign-in on, and what the app may do there is what the vendor granted it.
- Turning an app off doesn't revoke what workspaces already connected. Each connection is removed in its own workspace.

## Alternatives considered

- **A row per service.** One sealed row keeps the nine under one check constraint and one read. They change together rarely, and the row is small.
- **An app per workspace.** A vendor's app names one callback address, the server's. A workspace that needs its own client at an MCP server that takes only approved ones already has it (`connectors/own-client.ts`).
- **Asking the vendor before keeping the values.** Only a client-credentials grant could, and most of these vendors have none for this kind of app.

## Addendum (2026-12-02): Composio's key in the same place

Instagram, WhatsApp, Gmail, Google Drive and the other services that go through Composio (ADR 0107) needed `COMPOSIO_API_KEY` in the environment, so an owner who never opens that file could not turn any of them on, and an agent could only say they were unavailable.

1. **A tenth row, `composio`.** It is not a sign-in of its own: its first value is the Composio project's API key, its second the webhook subscription's signing secret, which may stay empty (without it only Composio's webhooks are refused, as with the variables). It is stored, shown (the key's last 4), audited and removed like the other apps, and `COMPOSIO_API_KEY` still wins.
2. **Live without a restart.** The mail adapters' `composio` is read through a getter that builds the client from the environment's key, else the saved one, and keeps it while the key stays the same. Whatever was built once at boot reads it at every use: `withLiveComposio` gives a dependency object a live `composio`, and `withComposio` takes a function. The workers' Composio round asks for a client each time.
3. **The guide.** Step 1 opens Composio's dashboard for the project's API key, step 2 gives the optional webhook address (`/api/webhooks/composio`) instead of a callback, step 3 takes the key and the optional secret. The row says what one key carries.
4. **What agents say.** Asked for a service that goes through Composio while there is no key, `offer_connect_app` and `find_tools` name Settings › Connectors and MCPs › Sign-ins this server offers › Composio › Turn on (`turnOnAdvice`), and the catalog's note for managers says the owner adds the key in Settings.
