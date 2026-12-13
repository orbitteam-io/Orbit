# Orbit meeting records and channel intake

## Availability

The `meetings` pilot enables private notes for a workspace member who can talk to the chosen Orbi. A participant can review an exported transcript on their device or enter notes directly. The private record, the reviewed text and an optional file fingerprint persist on the Orbit server. The original file stays on the device. The user must have permission to import and retain the selected information. The application does not establish consent on its own. Keep the feature disabled in deployments whose policies forbid these imports.

An operator may add `team` for an independent, reviewed brief. The form starts empty. No transcript, meeting title, room identifier, notes, attendee names or file digest automatically travel to the board. The author enters what the team may see and reviews it before publishing. The board checks the current writer and Orbi permissions. Deleting private notes does not remove a separately authorized team work item.

Admission rehearsal is a state simulation. Meet, Zoom and Teams URLs identify a room and a single start time. No call is joined and no device is activated. A repeated request for the same Orbi, room, start minute and mode reuses the existing occurrence. Each recurring date requires its own consent. A declined, removed, left or cancelled rehearsal cannot resume. Deleting a record retains a minimal anti-replay marker and removes the private content. The recent list is limited to 75 records.

The browser recognizes UTF-8 WebVTT, SRT and plain text files up to 1 MiB. It proposes excerpts from opening lines and explicit statements about decisions, owners or due dates. This is a deterministic selection that may miss or misclassify statements. Questions marked with a question mark and @Orbi or @Orbit mentions are separated for local review and excluded from the suggested notes. Review every field before saving. The server rejects known credential patterns. This check does not replace human review for confidential content.

## Signed metadata inbox

Enable `meetings,ingest` only for a deployment approved to receive channel events. Leave `ORBIT_CHANNEL_INSTALLATIONS` unset to reject every callback. Supply it through the secret manager as a JSON array of installation records. The fields below describe the required input.

| Field | Meaning |
| --- | --- |
| `id` | Unique installation identifier, 1–80 ASCII letters, digits, underscores or hyphens. Use a fresh ID for a reinstall. |
| `provider` | `slack` or `teams` |
| `tenant`, `appId`, `botId` | Provider workspace or tenant, installed app and bot user or activity recipient |
| `orgId`, `agentId` | Exact Orbit workspace and Orbi UUIDs |
| `expiresAt` | UTC ISO 8601 expiration time |
| `secret` | Slack app signing secret or a unique Teams bridge signing key, 32–200 characters. Keep this inside the secret manager. |
| `conversations` | Allowlist of group or channel conversation IDs, empty for direct messages only |
| `bindings` | Explicit verified actor links, each with `actor` for the external sender and `userId` for the internal Orbit member |

The endpoint is `POST /api/orbit-channel/{id}`. Slack uses its Events API signature on the original request body. Teams requires a trusted upstream service using the Microsoft SDK to authenticate the original activity, validate its app and tenant, and forward only approved messages. Raw Teams bearer tokens are rejected. The bridge supplies `X-Orbit-Request-Timestamp` as Unix seconds and `X-Orbit-Signature` as `v1=` followed by the lowercase hexadecimal HMAC-SHA256 of `v1:{id}:{appId}:{timestamp}:{rawBody}`. Use the installation’s signing key. The signature expires after five minutes. Keep the bridge disabled until separately verified.

The inbox records routing metadata, event time and attachment presence. The UI shows a pseudonymous thread reference and up to 100 recent receipts in event-time order. Event retries do not create another receipt within an installation. The API reads no file bytes, creates no agent runs and posts no responses. Chat linkage grants no Graph access. An uninstall or revocation disables the installation and hides its receipts. Removing a binding, withdrawing its tenant allowlist or disabling intake requires an operator configuration update and restart. Before admitting users, define retention and deletion for routing metadata, logs and backups. This pilot has no automated retention sweep.

## Authorized Teams export

The CLI in `apps/server/scripts/meeting-transcript.ts` is separate from the channel inbox. Use it only where a tenant permits the signed-in user's delegated Graph transcript access. A credential broker under the tenant's control must provide an ephemeral stdin JSON object with a delegated `token` and a `request` object containing the approved `meetingId`, `callId`, `transcriptId` and `authorized` set to true. Do not place tokens in arguments, source, shared documents, logs or chat. The CLI accepts a pipe and an explicit destination with `--authorized-export new-private-file.vtt`. The destination must be new, private and outside synchronized folders unless policy permits synchronization.

The reader requests the signed-in user's scheduled-meeting transcript list and only fetches text if the exact occurrence and transcript agree. It refuses redirects and ignores content links returned in metadata. It distinguishes an absent transcript, an incomplete listing, a processing delay, an authorization failure and a policy refusal. A refusal ends the operation. The CLI does not retry with a different identity, vendor or format. Use the resulting VTT in the browser review flow and remove it in accordance with the organization's retention policy. No broker or production credentials are supplied here.

## Verification and release boundaries

Run `bun test apps/server/test/master-meetings.test.ts apps/server/test/meeting-transcript.test.ts apps/web/test/meeting-notes.test.ts` and `bun test apps/web/test/master-meetings.test.tsx` from the repository root. The database tests use PGlite and the Graph tests inject responses. These tests do not establish live provider support. Real provider installations, a verified Teams bridge, OAuth, admission and removal in live calls, chat replies, media and transcription, participant consent, external delivery and the six provider-pair tests remain outside local verification.

Reference material includes [Slack request verification](https://docs.slack.dev/authentication/verifying-requests-from-slack/), [Slack Events API](https://docs.slack.dev/apis/events-api/), [Teams activities](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/build-conversational-capability), [Graph transcript list](https://learn.microsoft.com/en-us/graph/api/onlinemeeting-list-transcripts?view=graph-rest-1.0) and [Graph transcript content](https://learn.microsoft.com/en-us/graph/api/calltranscript-get?view=graph-rest-1.0).
