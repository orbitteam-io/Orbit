import { channelTopic, chatActivityTopic, type PubSub, typingTopic } from "@cyryx-orbit/adapters";
import type { ConnectIntent } from "../ai-intent";
import type { MessageView } from "../messages";
import type { AgentRun } from "../runs";
import { activityLine } from "./activity";
import type { ChannelEvent } from "./channel-event";
import type { DecidedBy } from "./decided-by";

/** A message up to this many bytes goes whole in its `message.created`; a bigger one is read over HTTP. */
const INLINE_LIMIT = 6000;

/** To the channel's subscribers. Live updates are best effort: an app catches up from the API when it reconnects. */
export async function publishChannelEvent(pubsub: PubSub | undefined, event: ChannelEvent): Promise<void> {
  if (!pubsub) return;
  try {
    await pubsub.publish(channelTopic(event.channelId), event);
  } catch {
    // Best effort, as above.
  }
}

/** How long "está digitando…" or "gravando áudio…" stays up with no new frame. */
export const TYPING_TTL_MS = 5000;

/**
 * "Marisa está digitando…", or with `kind: "voice"` "Marisa está gravando áudio…": to the conversation's apps for
 * `TYPING_TTL_MS`, and on `typingTopic`, where an agent's quiet window counts either (ADR 0112).
 */
export async function publishTyping(
  pubsub: PubSub,
  { kind, ...where }: { channelId: string; threadId: string | null; userId: string; kind?: "voice" },
) {
  const event: ChannelEvent = { type: "user.typing", ...where, ttlMs: TYPING_TTL_MS, ...(kind ? { kind } : {}) };
  const topics = [channelTopic(where.channelId), typingTopic];
  await Promise.all(topics.map((topic) => pubsub.publish(topic, event).catch(() => {})));
}

/**
 * A message that was posted: first the parts of a long agent text written ahead of it, each as its own message, then
 * its `message.created`, then its `channel.activity` for the conversation lists.
 */
export async function publishMessageCreated(pubsub: PubSub, posted: MessageView) {
  const { before, ...message } = posted;
  for (const part of before ?? []) await publishMessageCreated(pubsub, part);
  const authorUserId = message.author.type === "person" ? message.author.id : null;
  const fits = Buffer.byteLength(JSON.stringify(message)) <= INLINE_LIMIT;
  const told = fits ? { message } : { threadId: message.threadId, agentRunId: message.agentRunId, authorUserId };
  await publishChannelEvent(pubsub, {
    type: "message.created",
    channelId: message.channelId,
    messageId: message.id,
    ...told,
  });
  try {
    const line = activityLine(message);
    await pubsub.publish(chatActivityTopic, {
      type: "channel.activity",
      channelId: message.channelId,
      threadId: message.threadId,
      authorUserId,
      mentionedUserIds: message.mentionedUserIds,
      ...(line ? { line } : {}),
    });
  } catch {
    // The lists catch up the next time they are read.
  }
}

type RoutedRun = Pick<AgentRun, "id" | "agentId" | "threadRootId" | "triggerMessageId" | "replyInThread">;

/** A routed message's receipts (`message.routed`), then each run it started, thinking where it answers. */
export async function publishRouted(
  pubsub: PubSub | undefined,
  message: { id: string; channelId: string; threadId: string | null },
  routed: {
    strategy: "mention" | "dm" | "router" | "none";
    seenBy: string[];
    runs: RoutedRun[];
    reason?: string;
    decidedBy?: DecidedBy;
    referenced?: string[];
  } & Partial<ConnectIntent>,
) {
  const { strategy, seenBy, runs, reason, decidedBy, referenced, ...intent } = routed;
  await publishChannelEvent(pubsub, {
    type: "message.routed",
    channelId: message.channelId,
    messageId: message.id,
    seenBy,
    pickedBy: runs.map((run) => run.agentId),
    runs: runs.map((run) => ({ agentId: run.agentId, runId: run.id })),
    strategy,
    ...(referenced?.length ? { referenced } : {}),
    ...(reason ? { reason } : {}),
    ...(decidedBy ? { decidedBy } : {}),
    ...intent,
  });
  // Imported here, on call: runs.ts leads back to this module, and that circle at load time breaks the engine's start.
  const { replyThreadOf } = await import("../runs");
  for (const run of runs) {
    await publishChannelEvent(pubsub, {
      type: "agent.thinking",
      channelId: message.channelId,
      threadId: replyThreadOf(run),
      agentId: run.agentId,
      runId: run.id,
    });
  }
}
