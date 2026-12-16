# 0320. Conversation calls use temporary peer connections

Accepted 2026-12-15.

## Decision

Use the existing conversation membership and realtime transport to introduce browser peers. Check posting rights and membership on each signaling request, including the recipient's eligibility. Broadcast presence on the conversation topic. Send negotiation data only to the recipient's user topic, in bounded fragments for PostgreSQL notifications. Device IDs distinguish tabs. The browser drops stale presence and stops tracks on exit.

Media uses WebRTC. Joining discloses network addresses to peers and needs explicit microphone or camera consent. Operators can configure ICE servers and issue temporary TURN credentials with a server secret. No recording or media server is required. A mesh has limited capacity and some networks require a relay. Membership changes prevent further signaling but cannot recall previously delivered media or instantly terminate an established peer connection.

Participants may share their own local captions when supported. Notes remain editable. Only a deliberate recap request sends the reviewed text to an eligible agent through the existing metered plan or explicitly selected API path. A recap is text and cannot approve or execute an action.

## Verification

The server suite exercises membership, recipient isolation, rate limits and recap choice. A Chromium check exchanged real audio and video packets on synthetic devices with a local signaling harness. Cross-network TURN, physical devices and native mobile clients remain unverified.

## Spoken Orbi calls in the Lens pilot

An agent DM or a channel with agents can open one private Orbi call per
workspace tab. The host stays mounted across page changes within the same
organization and account. The web client uses the shared AgentAvatar renderer
for the picker, active speakers and minimized bar. It respects the account's
Dots or Space setting and the Orbi's existing appearance.

Use the OpenMausBot b121c5e spoken group routing rules with English and
Portuguese address forms. A named member, multiple mentions, everyone, or
a chosen default determines the recipients. Calls are turn-based. Local
recognition and installed local voices handle sound. The browser keeps
partial captions private. Push-to-talk requires release and a final caption.
An unavailable language pack leaves text input available. Hiding the page
or losing connectivity mutes the session. Interrupt cancels local playback
and pending requests. Already processed turns may still count toward usage.

Each selected recipient is resolved separately by the Lens service on every
turn. The text-only endpoint accepts the new utterance, participant names
and at most three previous exchanges. Peers' words are untrusted context.
Explicit API opt-in is required for an API selection. Plan users never
fall back to API. The model has no tools or authority to approve actions.
## Private call records

Migration 0428 stores one row per connected call and a response row per
spoken turn and Orbi. The client sends the same turn ID to each addressed
participant. The server claims each pair once before model dispatch, then
stores only the server's result. A response in flight may settle after
hangup. Deleting a call also deletes those rows. Typed turns, audio,
provisional captions and the live context window are never stored in this
record. Users can copy the combined session transcript before closing.

The workspace conversation interleaves private records by time, separately
from messages, unread state and model context. The owner must still belong
to the workspace and conversation to read a record. Each read rechecks
access. Participants invited from outside the channel receive no channel
history. No member can see another person's record through the call API.

The client refreshes a connected session every 30 seconds. A lost session
expires after two minutes. End, read or list reconciles expired calls.
Cancelled connection attempts and invalidated active participants do not
produce completed rows. The header shows a stable participant title and
elapsed time without spending a separate model request.

## Shared Orbi speech

The host owns call admission, metering and the private transcript. Joining
discloses transcription and allows the guest to decline or withdraw it.
A device grants permission over its existing WebRTC data channel only to
the selected host connection. No permission message means no transcription.
The host processes each consenting microphone independently with Orbit
speech, attributes the question to the authenticated peer and routes
replies through the existing plan path. Guest speech cannot opt into API
billing. Local-only sessions keep the previous host-only behavior.

The outgoing Web Audio mix combines the host microphone with Orbi speech,
never with incoming audio. Host mic mute and local playback volume do not
mute the Orbi for other people. The data channel still carries captions,
marked when speech is already on the audio track to avoid double playback.
Leaving tears down listeners and the mix. An active host is required.

Orbit audio keeps capture running during transcription, inference and
playback. Sustained speech interrupts the current response and cancels
remaining speakers. Each microphone has an ordered, bounded transcription
queue. Muting or withdrawing permission discards unfinished input. Speech
is submitted after a short pause. The signed-in runner returns a complete
structured answer. Longer replies start with the first sentence while
synthesizing the remainder. A private two-question voice check uses a
synthetic input track with the same call admission and billing checks.

For the internal Kokoro service, call clients request signed little-endian
24 kHz mono PCM. The browser schedules audio as data arrives and stops all
scheduled sources on interruption. Older clients retain MP3. A bounded
voice slot selects a server-defined voice or blend per language. The client
resolves collisions within a room by sorted Orbi ID. No user-supplied
model path, voice name or separate paid provider is accepted.

Personal Claude Code runners can opt into partial assistant text for text-only live calls.
Only top-level text deltas are forwarded. Tools stay disabled. The first complete
sentence can begin synthesis while the reply is being written. The final result
is authoritative for the transcript and usage. Hosted Claude runners redact complete words before forwarding them and still
redact the final reply. Older runners retain whole-response delivery. No additional model request or API fallback is made.

Shared plan calls group speech that starts while another microphone is still
speaking or being transcribed. Each speaker retains a separate caption. The
last speaker selects the responder, who receives the contributions in onset
order. A withdrawn track is excluded before dispatch. The group is capped
at 16 contributions and the existing 4,000 character request limit.

A shared Orbi call can be joined from a second device on the host account.
Ignore local device echoes and ordinary same-account presence. Keep one remote
slot per account and target signaling by device. The companion explicitly opts
into transcription and the original host retains plan dispatch and call records.

## Media visibility (2026-12-16)

In an expanded shared channel call, human participants can explicitly enable
their camera or share their screen. The call setup explains how to find these
controls before participants opt in. Joining a private Orbi call must never
enable channel access automatically. Camera and display tracks go to peers.
No video frames are attached to a model request. The agent tile is an avatar.
