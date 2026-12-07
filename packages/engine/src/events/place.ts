/** Where an event happens: its channel and its thread (null for the channel's main timeline, which a DM always is). */
export type InThread = {
  channelId: string;
  threadId: string | null;
};

/** An event of one agent's run, where that run answers. */
export type OfRun = InThread & {
  agentId: string;
  runId: string;
};

/** An event about one message of the channel, where that message is. */
export type OnMessage = InThread & {
  messageId: string;
};

/**
 * Why a run that stopped to wait isn't asking anyone. `computer`: its computer has no room yet (`queued`), is away
 * (`away`) or it waits behind others (`line`). `usage`: its plan's limit or its budget ran out, and it answers when
 * that renews. `outage`: its provider is down, and it tries again by itself.
 */
export type WaitsAlone = {
  outage?: true;
  computer?: "queued" | "away" | "line";
  usage?: "plan" | "budget";
};

/** How a run ended, as the apps tell it. */
export type RunEnding = "done" | "failed" | "waiting_approval" | "waiting_input" | "canceled";

/** A failure the apps put in the person's words: the error, its stable code (`run.budget_exceeded`…) and its values. */
export type RunFailure = {
  error?: string;
  errorCode?: string;
  errorParams?: Record<string, string>;
};
