# 0315. Voice messages from a paired Orbit Charm

Status: experimental, single API process. Firmware target is the Waveshare ESP32-S3-Touch-LCD-1.83. See [the bench guide](../../tools/charm/README.md).

## Constraints

A device has no app session, provider key, model selection or permission to list message history. A physical press captures one short message. DMs and the normal speech pipeline remain the source of truth. This transport adds no decision, tool or persistent-approval API. Normal agent permissions and existing automation still apply to every spoken request. Use a test agent with no privileged tools for evaluation.

## Pairing

The device opens `/api/charm/v1/socket` over validated TLS. The development bench permits loopback. A server-created pending socket receives a random six-letter challenge that lasts three minutes. No identity comes from the device. A signed-in app claims it with name, language and workspace under `/api/app/organizations/{orgId}/charms`. The app checks origin, session, workspace membership, pairing and posting rights, current voice service, plan, quota and accessible agents. Claim attempts are rate-limited per person. Anonymous sockets are bounded. The code is consumed atomically after authorization. The device receives the authorized roster, one item per message, then ready. No resume token is issued. Only the person in that workspace can list, ring or disconnect their active sockets. The server rechecks membership and agent audience on every turn and before it returns the reply.

A connection expires in eight hours at most. A lost connection, API restart or failover requires pairing again. Removal aborts playback and pending delivery to the device. A recording already accepted in the DM follows normal processing and retention. Logging out of an app alone does not delete an active pairing. Disconnect the Charm first. No additional database tables are required.

## Voice path

1. A begin frame contains one allowed agent UUID and a codec. The server caps each recording at 30 seconds. The board streams one 20 ms mono Opus packet from the 16 kHz microphone per frame. The virtual device posts raw signed 24 kHz mono samples on release. A cancellation before finish discards the take.
2. The server wraps Opus in Ogg or PCM in WAV and submits it through `openDm` and `acceptVoiceClip`. The current transcription job and usage limits apply. The existing workers receive an immediate wake-up.
3. The server follows only that clip's message ID and its agent run in the same workspace and channel. A run awaiting input or approval, a missing correlation or a timeout directs the person to the app. No fallback reads the latest DM.
4. The device receives the speakable version of the authorized reply, then 24 kHz mono signed little-endian PCM in blocks of up to 1,920 bytes. The physical device low-pass filters and converts 24 kHz to the 16 kHz stereo I2S bus. The text and audio share Orbit's read-aloud limit. No streaming provider or unsupported language means text only. The ordinary MP3 endpoint is unchanged.

## Before wider availability

Measure time to first PCM with the deployed speech service and real simultaneous users. The 350 ms status poll and the transcription queue require load tests. Check reverse-proxy upgrades, connection limits, actual client address attribution and one-process routing. Multiple API processes require coordinated claims, revocations and presence. Require local confirmation for higher-trust capabilities, device-bound credentials for reconnect, and a signed OTA release and rollback path. Validate accent coverage, speaker gain, touch behavior, power and thermal behavior on hardware. Review which agents may receive voice requests from an unattended device before a public release.
