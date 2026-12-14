# 0281. WhatsApp's own agents as a surface the server carries

- Status: Accepted
- Date: 2026-12-07
- Extends: ADR 0187 (outside chat surfaces), ADR 0226 (confirming from a surface with a PIN), ADR 0250 (whose words
  count), ADR 0002 §5 (optional services behind an env var and an adapter)
- Code: adapter `packages/adapters/src/whatsapp-agents.ts` (`createWhatsAppAgents`, `parseUpdates`, `toWhatsAppText`,
  `splitWhatsAppText`, `oggOpusDurationMs`); config `WHATSAPP_AGENTS` in `packages/config/src/schema.ts`; db
  `whatsapp_agent_keys` in `packages/db/src/schema/surfaces.ts`, migration 0384; engine
  `packages/engine/src/surfaces/whatsapp.ts` (`linkWhatsApp`, `whatsappStatus`, `claimWhatsAppKeys`,
  `pollWhatsAppKey`, `pushWhatsAppDelivery`, `createWhatsAppPoller`), the surface registry in `surfaces/config.ts`
  (`WHATSAPP_SURFACE`, `surfaceNamed`, `anySurfaceOn`, `surfaceAllowedFor`), `surfaces/deliveries.ts`
  (`SURFACE_PUSH_JOB`, `pushableDelivery`, `closePushed`); server `apps/server/src/engine.ts` (the job),
  `workers.ts` (`whatsappPoll`), `start.ts` (`whatsappAgentsOn`), routes `GET /api/app/me/whatsapp` and
  `POST /api/app/organizations/{orgId}/whatsapp` in `routes/app/surfaces.ts`; client `useWhatsApp`,
  `useLinkWhatsApp`; web `components/WhatsAppLink.tsx` in Settings › Notifications; phone
  `apps/mobile/src/features/me/WhatsAppLink.tsx` (`WhatsAppRow`, its line `whatsAppLine` in `me/surface.ts`) in Notificações

## Context

WhatsApp now lets a person add an outside AI as an agent: Settings › Agents › Add an agent makes a one-to-one chat and
an API key (the agent's chat info › API key). The chat talks only to the person who made it, Meta verifies that
person, and the API is at `https://api.whatsapp.com/agent/v1`: updates by long polling (`GET /updates`, one poller per
key, no webhook, kept 30 days), `POST /messages` in the Cloud API's shape, `POST /statuses` for read and typing,
`/media` for files, about 12 calls a minute per kind and 15 polls. Agent chats are not end-to-end encrypted.

ADR 0187's bridge already carries a person's conversation with the right hand to an outside chat, with the turn's
refusals, the PIN page and the fallback to the app, but it needs a separate service pulling over the operator listener.
For WhatsApp's agents no service is needed: the key is the person's own, and the server can call WhatsApp itself.

## Decision

1. **A second kind of surface.** Besides the bridge's one surface, the server carries WhatsApp's agents, id
   `whatsapp`, when `WHATSAPP_AGENTS=on` (off by default; a bridge named WhatsApp keeps the name and this stays off).
   Every surface function that used "the" surface now reads the surface of the link or message it handles
   (`surfaceNamed(meta.via.surface)`, `activeLinkById(meta.via.linkId)`), so a person may have both.
2. **Linking is pasting the key in the signed-in app.** Only the agent's maker sees its key and only they can write
   to it, so the paste is the confirmation the bridge's code and confirm give. WhatsApp is asked once (`GET /updates`
   without an offset: it answers with the head, so nothing older is replayed), then one transaction replaces the
   account's earlier WhatsApp link, inserts an active `surface_links` row (`external_id` = `key:` + a digest of the
   key) and the key sealed with the server's key wrapper (envelope encryption, AAD bound to the link) in
   `whatsapp_agent_keys`, and queues the "linked" email with its undo. The same key on another account is
   `surface.taken`. Ending the link ends the key (cascade), on every path ADR 0187 §2 lists.
3. **Polling.** A worker tick every 2 s takes the lease (`poll_until`, `for update skip locked`) of keys free now and
   starts their polls without waiting: one poller per key across processes, as WhatsApp allows. A poll holds up to
   25 s, then the lease ends at least 4.5 s out, under 15 polls a minute. Each message is marked read with "typing…",
   then posted through `postFromSurface` (the bridge's own path: rate limits, files, voice notes, `clientId` from
   WhatsApp's id so a resend posts once), and the cursor moves after the batch. Voice notes carry no length, so it is
   read from the Ogg page's granule position. A key WhatsApp refuses pauses for a day and shows on the settings row
   ("paste a new one"); another poller pauses a minute; a limit waits what WhatsApp says.
4. **Whose words.** Only the maker writes there and WhatsApp checks who that is, so a message is the person's own
   (`meta.ownWords`), as a bridged one is; a forwarded one (`context.forwarded`) is someone else's
   (`meta.readOutside`).
5. **Replies are pushed.** The reply hook writes the delivery as for the bridge, plus a `surface.push` job for a
   surface the server carries. The job reads the delivery through the same checks as the bridge's list, uploads its
   files, sends its words converted to WhatsApp's marks in 4096-character pieces, a question's choices numbered and a
   card's link into the app, then closes it as sent and marks the DM read. A refusal of the key or the address falls
   back to the in-app notification; a failure that sent nothing retries; one that may have sent something closes as
   sent rather than say it twice. The bridge's `GET /deliveries` never lists them. Nudges (ADR 0234) stay the bridge's.
6. **The turn.** Everything ADR 0187 §6 and ADR 0226 say of a surface turn holds, naming WhatsApp: no cards, sensitive
   acts confirmed with the PIN on a page linked in the chat, set from the same settings row.

## Consequences

- The person needs a WhatsApp with Agents (Meta rolls it out gradually). Nothing to set up on our side but the switch.
- The server makes outbound calls to `api.whatsapp.com` and `lookaside.fbsbx.com` only; no public URL is needed.
- A stolen database alone reveals no key; the key wrapper opens them. A leaked key lets its holder read and write that
  one chat, as WhatsApp's own design does; the person revokes it in WhatsApp and pastes a new one.
- X and Instagram offer no such personal agent: they need an account of ours that people message, decided apart.

## Addendum of 2026-12-09: a chat for each agent

WhatsApp lets a person add up to five agents, each its own chat with its own key. Every chat answered as the right hand
until now; a person can now give each chat one of their agents.

1. **The link names who answers.** `surface_links.agent_id` (migration 0386) is null for the right hand, as every link
   was, or one agent of the workspace; an agent deleted takes its link. One right hand link per account and surface
   stays (`surface_links_one_per_account`, now only where `agent_id` is null), and one link per account, surface and
   agent besides (`surface_links_one_per_agent`). The bridge and Instagram never set it.
2. **Who may be named.** `surfaceAgentFor` in `packages/engine/src/surfaces/agent.ts`: the right hand through
   `keplerFor`, otherwise an agent of the workspace that is not archived, not a built-in and that this person may talk
   to (`canTalkTo`). Asked again for every message that arrives (`postFromSurface` posts in the person's DM with that
   agent) and every reply that goes out (`viewOf` in `deliveries.ts`), so an agent whose audience no longer takes the
   person stops answering there. Only that agent's replies to a turn on that link become its deliveries.
3. **Linking.** `POST …/whatsapp` takes an optional `agentId` (the right hand's own id reads as none). The pasted key
   replaces the account's chat for the same agent and this key's chat for another agent; a sixth chat is
   `whatsapp.too_many` (`WHATSAPP_MAX_AGENTS`, WhatsApp's own limit). `GET /me/whatsapp` adds `links` (the right
   hand's first) and `max`; `link` stays the first of them, so an older app reads what it read before.
4. **One PIN.** The person keeps one PIN on WhatsApp (ADR 0226): setting it on one chat sets every chat of theirs there
   (`setMySurfacePin`), and a new chat takes it.
5. **Apps.** Under the WhatsApp row, a row per agent's chat with its face, and Add an agent, which picks who answers
   (web `AgentPickerDialog`, phone the pushed agent picker) before the same three steps, named for that agent.

## Addendum 2026-12-14

The inbound adapter also accepts interactive reply labels, button text and templates carrying text or header media. The existing downloader accepts only provider media IDs and enforces the same byte limit. Links, action IDs and button payloads never become download requests or agent actions.
