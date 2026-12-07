import { plainLine } from "@cyryx-orbit/ui/markdown";
import { cutText } from "../format";
import { type MessageMedia, mediaOf } from "../media";
import { voiceOf } from "./voice";

/** Length of a channel's last-message preview (plain text). */
export const CHANNEL_PREVIEW_LENGTH = 140;

/** Plain text for a card or a preview (`plainLine`), at most `max` chars. `@mentions` stay. */
export function snippetOf(text: string | null | undefined, max: number): string {
  if (!text) return "";
  const plain = plainLine(text, max);
  if (plain.length <= max) return plain;
  return `${cutText(plain, max - 1).trimEnd()}…`;
}

/** Notices whose body people may read as it is: a routine's report, a fast reply, a GitHub event's line. */
const READABLE_NOTICES = new Set(["routine_handoff", "talker_reply", "github_event"]);

/**
 * A message's text for what lists it (previews, notifications, quotes, snippets): of a voice message only what was
 * typed beside it, never its words (ADR 0100).
 * A notice's body is written for the agent, in English: only what people may read of it (a routine's report, a fast
 * reply, another agent's own answer), else nothing, as the chat's `noticeView` does. What happened on GitHub lists as
 * its line with who wrote it (the apps word it by `previewMeta`): the words alone, under the agent's name, would read
 * as the agent's.
 */
export function readableBody(body: string, meta: Record<string, unknown> | null | undefined): string {
  const voice = voiceOf(meta);
  if (voice) return voice.text ?? "";
  const notice = meta?.notice as { kind?: unknown; refs?: { answer?: unknown } } | undefined;
  if (!notice || typeof notice !== "object") return body;
  if (READABLE_NOTICES.has(notice.kind as string)) return body;
  // Another agent's own answer to a question is theirs to read.
  const answer = notice.refs?.answer;
  return notice.kind === "consult_reply" && typeof answer === "string" ? answer : "";
}

/**
 * A message of only a GIF or a sticker (ADR 0091): which, so a preview with no text says it in the reader's
 * language ("GIF", "Figurinha"); null for a message with text or without media.
 */
export function previewMediaKind(
  body: string | null | undefined,
  meta: Record<string, unknown> | null | undefined,
): MessageMedia["kind"] | "voice" | null {
  const voice = voiceOf(meta);
  if (voice) return voice.text ? null : "voice";
  if ((body ?? "").trim() !== "") return null;
  return mediaOf(meta)?.kind ?? null;
}
