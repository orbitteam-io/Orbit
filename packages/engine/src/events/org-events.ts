import { orgTopic, type PubSub, userTopic } from "@cyryx-orbit/adapters";

/**
 * A workspace's events, read by the WebSocket server and not sent to the apps as they are: a change of membership
 * drops the subscriptions it ends at once, without waiting for a reconnect (docs/adr/0010-realtime.md).
 * - `membership.revoked`: `userId` left or was taken out of one channel (`channelId`) or of the workspace. `quiet`
 *   when nobody else took them out (they left, deleted their account, or were blocked), so their apps say nothing.
 * - `channel.archived`: the channel is gone for everyone.
 * - `org.broadcast`: something any member may see (issues of the whole workspace, the calendar), sent on with
 *   `scope: "org"`.
 */
export type OrgEvent =
  | { type: "membership.revoked"; orgId: string; userId: string; channelId?: string; quiet?: true }
  | { type: "channel.archived"; orgId: string; channelId: string }
  | { type: "org.broadcast"; orgId: string; event: { type: string; [key: string]: unknown } };

/**
 * Broadcast when an owner (`by`) deleted the workspace: it reads only from now on, its people's sockets staying open,
 * and it is gone for good at `dueAt` unless an owner brings it back first.
 */
export type OrgDeletingEvent = {
  type: "org.deleting";
  orgId: string;
  dueAt: string;
  by: { id: string; name: string };
};

/** Best effort: access is checked again on every subscribe and every HTTP request anyway. */
export async function publishOrgEvent(pubsub: PubSub | undefined, event: OrgEvent): Promise<void> {
  if (!pubsub) return;
  try {
    await pubsub.publish(orgTopic(event.orgId), event);
  } catch {
    // Best effort, as above.
  }
}

const broadcast = (pubsub: PubSub | undefined, orgId: string, event: { type: string; [key: string]: unknown }) =>
  publishOrgEvent(pubsub, { type: "org.broadcast", orgId, event });

/**
 * A routine's runs changed (one queued, started or ended), so the apps showing them read them again. Its id is all
 * that goes out: what each person may see stays behind the routines' own endpoints.
 */
export const publishRoutineRuns = (pubsub: PubSub | undefined, orgId: string, routineId: string) =>
  broadcast(pubsub, orgId, { type: "routine.runs", orgId, routineId });

/**
 * Something in the workspace's Vault changed (ADR 0144): an item, a connection, a sync. Nothing more goes out, not
 * even which item: each app reads again what its person may see.
 */
export type VaultChangedEvent = { type: "vault.changed"; orgId: string };

export const publishVaultChanged = (pubsub: PubSub | undefined, orgId: string) =>
  broadcast(pubsub, orgId, { type: "vault.changed", orgId } satisfies VaultChangedEvent);

/**
 * The team changed (an agent made, renamed, given a new look, archived, brought back or deleted), so the apps read
 * their lists again. No ids: what each person may see stays behind the agents' own endpoints.
 */
export const publishAgentsChanged = (pubsub: PubSub | undefined, orgId: string) =>
  broadcast(pubsub, orgId, { type: "agents.changed" });

/**
 * A channel was made, renamed, archived, brought back or deleted, or its members changed. Sent on the workspace's topic,
 * unlike `channel.member_*`, since nobody is subscribed yet to a channel made a moment ago. No ids, as for the agents.
 */
export const publishChannelsChanged = (pubsub: PubSub | undefined, orgId: string) =>
  broadcast(pubsub, orgId, { type: "channels.changed" });

/**
 * A list any member may have open changed: the Drive's files (saved, changed, moved, deleted, restored), the calendar,
 * the routines, or what agents learned in the background. No ids, as for the agents: each app reads again what its
 * person may see.
 */
export const publishListChanged = (
  pubsub: PubSub | undefined,
  orgId: string,
  list: "artifacts" | "calendar" | "routines" | "memory",
) => broadcast(pubsub, orgId, { type: `${list}.changed` });

/** An event for one person, sent on to each of their connections open in that workspace. */
export type UserEvent = { type: string; [key: string]: unknown };

export async function publishUserEvent(pubsub: PubSub | undefined, orgId: string, userId: string, event: UserEvent) {
  if (!pubsub) return;
  try {
    await pubsub.publish(userTopic(orgId, userId), event);
  } catch {
    // Best effort: the app reads it again when it reconnects.
  }
}
