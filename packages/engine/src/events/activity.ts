import { isConfidential, wordsOf } from "../confidential";
import {
  CHANNEL_PREVIEW_LENGTH,
  type PreviewMeta,
  previewMediaKind,
  previewMeta,
  readableBody,
  snippetOf,
} from "../message-preview";
import type { MessageView } from "../messages";
import { isQuietNotice } from "../notices";

/**
 * A new message as the conversation lists show it (`listChannels`, `listDms`), sent with its `channel.activity`, so
 * the apps patch their row instead of reading the list again: whether it counts as unread, and its line when it may
 * be a list's last.
 */
export interface ActivityLine {
  id: string;
  createdAt: string;
  /** Whether it counts as unread for whoever hears it: neither a quiet notice nor a sticker an agent sent after its reply. */
  counts: boolean;
  /** Its line, when it may be the last one: a channel's top-level message, any message of a DM. None for a routine's call. */
  last?: {
    authorType: "person" | "agent" | "app";
    authorId: string | null;
    /** As a channel's row shows it, up to `CHANNEL_PREVIEW_LENGTH` characters. */
    preview: string;
    /** As a DM's row shows it. */
    body: string;
    meta: PreviewMeta | null;
    mediaKind: "gif" | "sticker" | "voice" | null;
  };
}

/** Past this many bytes the line stays out and the lists read again, so the whole payload fits under NOTIFY's limit. */
const ACTIVITY_LINE_LIMIT = 2000;
/** How much of its words a DM's row keeps. */
const DM_BODY_LENGTH = 200;

/** A routine calls its agent with a person's message the chat hides: the agent's answer is the line instead. */
const isRoutineCall = (message: MessageView) => message.author.type === "person" && message.meta?.routine !== undefined;

/**
 * `message` as an `ActivityLine`, or null: for a confidential message, which fewer people than the channel's may read,
 * and for one too heavy to send.
 */
export function activityLine(message: MessageView): ActivityLine | null {
  const meta = message.meta ?? {};
  if (isConfidential(meta)) return null;
  const counts = !isQuietNotice(meta) && meta.mediaAfter == null;
  const line: ActivityLine = { id: message.id, createdAt: message.createdAt, counts };
  if (counts && !isRoutineCall(message)) {
    const words = readableBody(wordsOf(message.body, meta), meta);
    line.last = {
      authorType: message.author.type,
      authorId: message.author.id,
      preview: snippetOf(words, CHANNEL_PREVIEW_LENGTH),
      body: words.slice(0, DM_BODY_LENGTH),
      meta: previewMeta(meta),
      mediaKind: previewMediaKind(message.body, meta),
    };
  }
  return Buffer.byteLength(JSON.stringify(line)) <= ACTIVITY_LINE_LIMIT ? line : null;
}
