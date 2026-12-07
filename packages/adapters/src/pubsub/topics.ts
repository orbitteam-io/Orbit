/** The topics events travel on. "Server-side" ones are read by the server and never forwarded to an app as they are. */

/** Everything happening in one channel. */
export const channelTopic = (channelId: string) => `channel:${channelId}`;

/** Server-side: every `user.typing`, also published on its channel's topic (an agent's quiet window, ADR 0112). */
export const typingTopic = "typing";

/** Server-side organization events (membership changes). Never forwarded to clients as is. */
export const orgTopic = (orgId: string) => `org:${orgId}`;

/** Events for one person in one organization (approvals waiting for them, DMs). */
export const userTopic = (orgId: string, userId: string) => `user:${orgId}:${userId}`;

/** Server-side: each new message's channel, for the unread marks of its members' sockets. Never forwarded as is. */
export const chatActivityTopic = "chat-activity";

/** Server-side signal that one upload to the Drive finished (`upload_file`, ADR 0025). Never forwarded to clients. */
export const uploadTopic = (uploadId: string) => `upload:${uploadId}`;

/** Server-side: a request (`machine_rpc` row) for a machine whose socket this replica holds (ADR 0025). */
export const machineRpcTopic = (replicaId: string) => `machine-rpc:${replicaId}`;

/** Server-side: the reply to one `machine_rpc` row is written. */
export const machineRpcReplyTopic = (rpcId: string) => `machine-rpc-reply:${rpcId}`;

/** Server-side: the `brain.event` frames of one run's brain turn on a connected computer (ADR 0032). */
export const brainTopic = (runId: string) => `brain:${runId}`;

/**
 * Server-side: one live file's stored changes and presence, between the processes that hold it (ADR 0196 §4): each
 * change's number (and the change itself when it fits), presence updates. Never forwarded to clients as is.
 */
export const liveTopic = (fileId: string) => `live:${fileId}`;

/**
 * Server-side: who is in each live file, as each process sees it (ADR 0196 §5), every workspace's on one topic, since
 * the process asked who is in a file may hold none of it. Ids only. Never forwarded.
 */
export const livePresenceTopic = "live-presence";

/**
 * Local to each replica, never sent to Postgres: events published meanwhile never reached its subscribers (its LISTEN
 * was deaf, or some NOTIFY failed), so the apps on its sockets must read again.
 */
export const listenResumedTopic = "pubsub.resumed";
