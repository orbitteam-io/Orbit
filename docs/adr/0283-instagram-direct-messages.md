# 0283. Instagram direct messages as a surface the server carries

- Status: Accepted
- Date: 2026-12-07
- Extends: ADR 0187 (outside chat surfaces and their linking code), ADR 0226 (confirming from a surface with a PIN),
  ADR 0281 (a surface the server carries itself, `surface.push`), ADR 0170 §4 (links a vendor fetches a file from),
  ADR 0002 §5 (optional services behind env vars and an adapter)
- Code: adapter `packages/adapters/src/instagram-messaging.ts` (`createInstagramMessaging`,
  `instagramSignatureOk`, `parseInstagramWebhook`, `toInstagramText`, `splitInstagramText`); config
  `INSTAGRAM_ACCESS_TOKEN`, `INSTAGRAM_APP_SECRET`, `INSTAGRAM_VERIFY_TOKEN`, `INSTAGRAM_USERNAME`; db
  `instance_secrets` row `instagram_token` (migration 0385); engine `packages/engine/src/surfaces/instagram.ts`
  (`handleInstagramEvent`, `handleInstagramWebhook`, `pushInstagramDelivery`, `createInstagramToken`), the surface
  registry in `surfaces/config.ts` (`INSTAGRAM_SURFACE`, `instagramFromConfig`, `codeSurface`, `pushedSurface`),
  `surfaces/links.ts` (a code names its surface); server `GET`/`POST /api/webhooks/instagram` in
  `routes/webhooks.ts`, `?surface=instagram` on `GET /api/app/me/surface-links` and
  `POST /api/app/organizations/{orgId}/surface-link/code`, `instagram` in `GET /api/app/auth-config`, the weekly
  token refresh in `workers.ts`; client `useSurfaceLinks("instagram")`; web `SurfacePrefRow surface="instagram"` in
  Settings › Notifications, phone `SurfaceLinkRow surface="instagram"` (`apps/mobile/src/features/me/SurfaceLink.tsx`)
  in Notificações

## Context

People asked to talk to their workspace's assistant from Instagram the way they can from WhatsApp (ADR 0281).
Instagram has no agent a person makes for themselves. What it has is Meta's messaging API for a professional
account: direct messages to that account come in by webhook, and the account may answer within 24 hours of the
person's last message. So the person writes to one account that the server runs, and the server must learn which
Orbit account each Instagram sender is.

ADR 0187 already links an outside sender to an account with a code made in the app and confirmed there. Instagram's
`ig.me/m/<username>?ref=<code>` links hand a code over when the chat opens, so the person needs to type nothing.

## Decision

1. **One account per server, switched on by its four settings.** `INSTAGRAM_ACCESS_TOKEN` (the account's long-lived
   token from the Instagram API with Instagram login), `INSTAGRAM_APP_SECRET` (checks each webhook body's
   `X-Hub-Signature-256`), `INSTAGRAM_VERIFY_TOKEN` (answers Meta's address check) and `INSTAGRAM_USERNAME`. With any
   missing, nothing about Instagram shows and the webhook answers 404. A bridge named Instagram keeps the name, and
   Instagram stays off, as for WhatsApp.
2. **Linked with ADR 0187's code.** The app's code names its surface (`instagram`; a bridge code keeps its first
   shape), and its open link is `https://ig.me/m/<username>?ref=<code>`. The code arrives as the link's `ref`, with
   the person's first message or alone, or typed as a message. It makes a pending link with the sender's @username
   and name, and the person confirms it in the app, as on the bridge. A code made for another surface is as gone.
   Then the "linked" line goes out as a pushed delivery.
3. **Messages in by Meta's webhook.** A linked sender's message is posted through `postFromSurface` (their own
   words, ADR 0250), its pictures, videos, audio and files downloaded only from Instagram's hosts; a shared post or
   reel comes as its link. The account's echoes and deleted messages are skipped. `stop` (or `parar`) ends the link
   from Instagram, as the consent line promises. A sender with no link hears once a day how to link. A failing event
   is logged and skipped, so Meta doesn't send the whole batch again for it.
4. **Replies out by `surface.push`** (ADR 0281's job): plain text, since Instagram draws no Markdown, in pieces of at
   most 1000 bytes. Files go as links Meta fetches for an hour (ADR 0170 §4), only on a server the internet reaches.
   Past the 24 hours, a refused token or a person Instagram no longer reaches, the reply falls back to the in-app
   notification. A send that may have gone out is never sent twice.
5. **No unread nudge.** ADR 0234's nudge stays the bridge's: it would fall outside Meta's 24-hour window.
6. **The token keeps itself alive.** Long-lived tokens last 60 days. Each process checks every 6 hours and refreshes
   the token once a week, keeping the refreshed one sealed in `instance_secrets` (`instagram_token`) with a digest of
   the token it grew from. A new `INSTAGRAM_ACCESS_TOKEN` starts over from itself.

## Consequences

- Linking is one tap and one message for the person. All the setup (the professional account, the Meta app, its
  review, the four settings) is the operator's, once.
- Meta's app review must approve `instagram_business_manage_messages` before people outside the app's testers can
  write to the account.
- Instagram direct messages to a business account are not end-to-end encrypted, and the person's @username and name
  are stored on the link, as the bridge stores a sender's.

## Addendum, 2026-12-07: Unified login

Meta no longer offers Instagram login to new apps: an app made now gets "API setup with Unified login", whose token is
a system-user access token for `graph.facebook.com` that never expires. With `INSTAGRAM_ACCOUNT_ID` set (the
account's Instagram id) the client calls that host and names the account in every path (`/{id}/messages`,
`/{id}?fields=id,username`), since `/me` there is the system user; the token refreshes nothing
(`InstagramMessaging.unified`, `createInstagramToken` returns at once). Without it nothing changes. The webhook, its
signature (the Meta app's secret) and the linking stay as they were. At every boot the server asks Meta to send the
account's `messages` and `messaging_referrals` to this app (`subscribe`, `POST …/subscribed_apps`): it changes nothing
once done, and a refusal is logged without stopping the server.
