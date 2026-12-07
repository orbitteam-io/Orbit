import type { CardEvent } from "./card-events";
import type { ChatMessageEvent } from "./message-events";
import type { RunEvent } from "./run-events";
import type { ToolEvent } from "./tool-events";
import type { WorkspaceEvent } from "./workspace-events";

/**
 * What goes live to the apps subscribed to a channel (docs/adr/0010-realtime.md). The database stays the truth: an
 * event only says what changed, and an app that missed one reads it again from the API.
 */
export type ChannelEvent = ChatMessageEvent | RunEvent | ToolEvent | CardEvent | WorkspaceEvent;
