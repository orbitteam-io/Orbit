import type { ArtifactView } from "../artifacts";
import type { CalendarEventView } from "../calendar";
import type { IssueActivityView, IssueView } from "../issues";
import type { MachineTaskView } from "../machine-tasks";
import type { ThreadChange, ThreadInfo, ThreadState } from "../threads";

/** One of this channel's issues was opened or changed. */
export type IssueEvent = {
  type: "issue.created" | "issue.updated";
  channelId: string;
  issue: IssueView;
};

export type IssueDeletedEvent = {
  type: "issue.deleted";
  channelId: string;
  issueId: string;
  number: number;
};

/** An issue got a comment. */
export type IssueCommentEvent = {
  type: "issue.comment";
  channelId: string;
  issueId: string;
  activity: IssueActivityView;
};

/** An event of this channel's calendar was made or changed. */
export type CalendarEventChangedEvent = {
  type: "calendar.event_created" | "calendar.event_updated";
  channelId: string;
  event: CalendarEventView;
};

/** An event was deleted, whole or some of its occurrences (`scope`, from `occurrenceStart`). */
export type CalendarEventDeletedEvent = {
  type: "calendar.event_deleted";
  channelId: string;
  eventId: string;
  scope: "this" | "following" | "all";
  occurrenceStart?: string;
};

/** A file was made or has a new version: the Drive's preview card. */
export type ArtifactEvent = {
  type: "artifact.created" | "artifact.updated";
  channelId: string;
  artifact: ArtifactView;
};

/** A file was deleted: it shows as removed, and can come back for 30 days. */
export type ArtifactDeletedEvent = {
  type: "artifact.deleted";
  channelId: string;
  artifactId: string;
};

/** Who is in a live file changed (ADR 0196 §5), so its cards ask `…/live/presence` again. Ids alone. */
export type LivePresenceEvent = {
  type: "live.presence";
  channelId: string;
  artifactId: string;
};

/** The channel's members changed; an agent says whether it answers on its own (`autoReply`). */
export type ChannelMemberEvent = {
  type: "channel.member_added" | "channel.member_removed" | "channel.member_updated";
  channelId: string;
  member: { type: "person" | "agent"; id: string; autoReply?: boolean };
};

/**
 * A thread's state, title or context changed (ADR 0029). `thread` is its fresh view when the server has one at hand
 * (a reply that opened a closed thread again sends `state` alone), without what is each person's own (`following`,
 * `unread`: each reads theirs from the API). `messageIds`: messages that left the channel (`moved`) or came back
 * (`returned`).
 */
export type ThreadUpdatedEvent = {
  type: "thread.updated";
  channelId: string;
  threadId: string;
  change: ThreadChange;
  state?: ThreadState;
  thread?: Omit<ThreadInfo, "following" | "unread">;
  messageIds?: string[];
};

/**
 * A background task on a connected computer started, told how it goes (its last line, files, time), ended, was cut
 * or resumed (ADR 0029). `task` is all of it, to put in place of the old one; `threadId` null is the main timeline.
 */
export type MachineTaskEvent = {
  type: "machine.task";
  channelId: string;
  threadId: string | null;
  task: MachineTaskView;
};

/**
 * A mission changed (ADR 0029): its status, plan, people, owner or computer, a decision, a review, a suggestion, a
 * task, a file edited on the computer. `change` names it, small details come along (`decision`, `review`,
 * `messageId`…), and the apps read `GET …/missions/{missionId}` for the rest. `threadId` is the mission's own thread.
 */
export type MissionUpdatedEvent = {
  type: "mission.updated";
  channelId: string;
  threadId: string;
  missionId: string;
  status: "proposed" | "active" | "paused" | "done" | "canceled" | "awaiting_close";
  change: string;
  [key: string]: unknown;
};

export type WorkspaceEvent =
  | IssueEvent
  | IssueDeletedEvent
  | IssueCommentEvent
  | CalendarEventChangedEvent
  | CalendarEventDeletedEvent
  | ArtifactEvent
  | ArtifactDeletedEvent
  | LivePresenceEvent
  | ChannelMemberEvent
  | ThreadUpdatedEvent
  | MachineTaskEvent
  | MissionUpdatedEvent;
