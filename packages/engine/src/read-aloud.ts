import { READ_ALOUD_MAX_CHARS, type ReadAloudVoice } from "@cyryx-orbit/adapters";
import { availableSpeakers, baseLanguage } from "@cyryx-orbit/adapters";
import { type Database, schema, and, eq } from "@cyryx-orbit/db";
import { requireChannelAccess } from "./channels";
import { unsealed } from "./confidential";
import { NotFoundError, ValidationError } from "./errors";
import { readableBody } from "./message-preview";
import { getMessage } from "./messages";

/**
 * An agent's reply read aloud (ADR 0273): the words as whoever reads the conversation sees them, without the marks
 * Markdown writes, spoken by the server's voice. Nothing is stored: each Listen asks the voice again.
 */

/** Markdown as it is heard: code blocks named, not spelled; links by their words; marks dropped. */
export function speakable(markdown: string): string {
  return (
    markdown
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/<https?:\/\/[^>]+>/g, " ")
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/^\s{0,3}#{1,6}\s+/gm, "")
      .replace(/^\s{0,3}>\s?/gm, "")
      .replace(/^\s*[-*+]\s+/gm, "")
      // A table: its divider is silent, each row is its cells one after another.
      .replace(/^\s*\|?[\s:-]+\|[\s|:-]*$/gm, "")
      .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_, cells: string) =>
        cells
          .split("|")
          .map((cell) => cell.trim())
          .filter(Boolean)
          .join(", "),
      )
      .replace(/(\*\*|__|\*|_|~~)(?=\S)([\s\S]*?\S)\1/g, "$2")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{2,}/g, "\n")
      .trim()
      .slice(0, READ_ALOUD_MAX_CHARS)
  );
}

/** The words of one agent's message as `userId` may read it, ready to speak; refused when there is nothing to say. */
async function words(db: Database, userId: string, orgId: string, messageId: string) {
  const message = await getMessage(db, orgId, messageId);
  if (!message || message.deletedAt) throw new NotFoundError();
  await requireChannelAccess(db, userId, orgId, message.channelId);
  if (message.authorType !== "agent")
    throw new ValidationError("Only an agent's reply is read aloud.", "read_aloud.not_agent");
  const shown = unsealed({ body: message.body, meta: (message.meta ?? {}) as Record<string, unknown> });
  const text = speakable(readableBody(shown.body, shown.meta) ?? "");
  if (!text) throw new ValidationError("This message has no words to read.", "read_aloud.empty");
  return { text, agentId: message.authorAgentId };
}

export async function readAloudText(db: Database, userId: string, orgId: string, messageId: string) {
  return (await words(db, userId, orgId, messageId)).text;
}

/** MP3 of an agent's message, in the voice for `language`. */
export async function readAloud(
  deps: { db: Database; voice: ReadAloudVoice },
  userId: string,
  orgId: string,
  messageId: string,
  language: string,
): Promise<Uint8Array> {
  if (!deps.voice.speaks(language)) {
    throw new ValidationError("This server has no voice for that language.", "read_aloud.language");
  }
  const { text, agentId } = await words(deps.db, userId, orgId, messageId);
  const v = schema.orbiVoices;
  if (agentId) {
    const [pref] = await deps.db
      .select()
      .from(v)
      .where(and(eq(v.orgId, orgId), eq(v.agentId, agentId), eq(v.language, baseLanguage(language))));
    if (pref && availableSpeakers(deps.voice.model, language).includes(pref.speaker))
      return deps.voice.speak({ text, language, speaker: pref.speaker });
  }
  return deps.voice.speak({ text, language });
}
