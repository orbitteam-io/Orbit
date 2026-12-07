import type { AgentActionView } from "../agent-actions";
import type { ConnectIntent } from "../ai-intent";
import type { MessageMemory } from "../message-memories";
import type { MessageView, ReactionCount } from "../messages";
import type { DecidedBy } from "./decided-by";
import type { InThread, OnMessage, RunEnding } from "./place";

/**
 * A message was saved. `message` is left out when it is too big for pub/sub, and the apps read it over HTTP; its
 * thread and run come anyway, so an app knows which live answer it closes before that read is back.
 */
export type MessageCreatedEvent = {
  type: "message.created";
  channelId: string;
  messageId: string;
  message?: MessageView;
  threadId?: string | null;
  agentRunId?: string | null;
  /** When `message` is left out: who wrote it (null for an agent), so their typing line stops with it. */
  authorUserId?: string | null;
};

/**
 * A person is typing (the apps' `typing` frame) or recording a voice message (`kind: "voice"`, also while it is
 * being written out). The apps drop it after `ttlMs`.
 */
export type UserTypingEvent = InThread & {
  type: "user.typing";
  userId: string;
  ttlMs: number;
  kind?: "voice";
};

/** The receipts of a message: who saw it and who answers. The router's scores never go out. */
export type MessageRoutedEvent = {
  type: "message.routed";
  channelId: string;
  messageId: string;
  seenBy: string[];
  pickedBy: string[];
  /** The run each chosen agent answers with: a new one, one it joined, or one an answer resumed. */
  runs?: { agentId: string; runId: string }[];
  /** Agents it names that won't answer, because they don't reply to this person. */
  blocked?: string[];
  /**
   * Agents it only mentions in passing, with no run by design: part of what a person asks another agent, or an
   * agent's mention the judge didn't read as a hand-off (ADR 0089).
   */
  referenced?: string[];
  strategy: "mention" | "dm" | "router" | "none";
  /**
   * `no_ai`: the workspace has no AI. `mention_needed`: no step could choose an agent (no Gyro, no small model, no
   * plan of the author's, no rule), and naming one still calls it.
   */
  reason?: string;
  /** Which of the router's steps chose (ADR 0074). */
  decidedBy?: DecidedBy;
  /** With `no_ai`: the Connect step the message calls for (`aiConnectIntent`). */
  intent?: ConnectIntent["intent"];
  provider?: string;
  autoOpen?: true;
};

/**
 * The author's own plan is reading a message that named nobody, which takes seconds: the apps say "Picking who
 * answers" until `message.routed`.
 */
export type MessageRoutingEvent = {
  type: "message.routing";
  channelId: string;
  messageId: string;
  step: "plan";
};

export type MessageClaimedEvent = {
  type: "message.claimed";
  channelId: string;
  messageId: string;
  agentId: string;
  runId: string;
};

/** The run that took a message reached an end. */
export type MessageHandledEvent = {
  type: "message.handled";
  channelId: string;
  messageId: string;
  agentId: string;
  runId: string;
  status: RunEnding;
  /** `no_ai`: the agent had no AI to think with. */
  reason?: string;
  /** Why it failed, or with `no_ai` why it had none, for the apps to word (`runErrorDetail`, `noAiDetail`). */
  errorCode?: string;
  errorParams?: Record<string, string>;
  /** `waiting_input` because its provider is down. */
  outage?: true;
  /** `waiting_input` on its computer: no room yet (`queued`), away (`away`) or behind others (`line`). */
  computer?: "queued" | "away" | "line";
  /** `waiting_input` on its plan's limit or its budget, until that renews; nobody is asked. */
  usage?: "plan" | "budget";
  /** It ended with no answer: it passed and posted nothing, or was canceled before it ran. */
  passed?: true;
};

/** A reaction was added or taken back: all of the message's reactions now, to put in place of the old ones. */
export type MessageReactionsEvent = {
  type: "message.reactions";
  channelId: string;
  messageId: string;
  reactions: ReactionCount[];
};

/** A message was pinned here (`GET …/channels/{id}/pins` lists them, the newest first). */
export type MessagePinnedEvent = OnMessage & {
  type: "message.pinned";
  pinnedByUserId: string;
  pinnedAt: string;
};

export type MessageUnpinnedEvent = {
  type: "message.unpinned";
  channelId: string;
  messageId: string;
};

/**
 * A comment on a picture, a video or a PDF was resolved or opened again (ADR 0208): its `meta.resolved` now, null
 * while open. A resolved comment's pin leaves the file.
 */
export type MessageResolvedEvent = OnMessage & {
  type: "message.resolved";
  resolved: { by: { type: "person" | "agent"; id: string }; at: string } | null;
};

/** In a DM between people, one of them read it up to `lastReadAt`: "Visto". */
export type ChannelReadEvent = {
  type: "channel.read";
  channelId: string;
  userId: string;
  lastReadAt: string;
};

/** An agent remembered something from this person's message: its memory marks now. */
export type MessageMemoriesEvent = {
  type: "message.memories";
  channelId: string;
  messageId: string;
  memories: MessageMemory[];
};

/**
 * The receipts of an agent's message changed (ADR 0037, round 2): one was linked to it, undone or redone. `actions`
 * is all of them now, to put in place of the old list.
 */
export type MessageActionsEvent = OnMessage & {
  type: "message.actions";
  actions: AgentActionView[];
};

export type ChatMessageEvent =
  | MessageCreatedEvent
  | UserTypingEvent
  | MessageRoutedEvent
  | MessageRoutingEvent
  | MessageClaimedEvent
  | MessageHandledEvent
  | MessageReactionsEvent
  | MessagePinnedEvent
  | MessageUnpinnedEvent
  | MessageResolvedEvent
  | ChannelReadEvent
  | MessageMemoriesEvent
  | MessageActionsEvent;
