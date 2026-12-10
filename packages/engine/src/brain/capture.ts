import { eq, schema } from "@cyryx-orbit/db";
import { serverText } from "@cyryx-orbit/i18n";
import { requireChannelAccess } from "../channels";
import { isConfidential } from "../confidential";
import { ForbiddenError, NotFoundError } from "../errors";
import { readableBody } from "../message-preview";
import { getMessage } from "../messages";
import { requireActiveMembership } from "../organizations";
import { personLocale } from "../requester";
import { requireHandbookWriter } from "./handbook";
import { type BrainDeps, type BrainNoteScope, type BrainNoteView, brainChanged, insertNote, noteView } from "./notes";

const { agents, channels, users } = schema;

/*
 * "Save to Brain" on a message (ADR 0310 §2): its words as a note, with who said it, where and when. A voice message
 * is kept as its transcript; the line under it is in the language of who kept it. A confidential thread's message never leaves its thread (ADR 0190), so it is refused.
 */

export async function captureMessage(
  deps: BrainDeps,
  userId: string,
  orgId: string,
  input: { channelId: string; messageId: string; scope?: BrainNoteScope; note?: string },
): Promise<BrainNoteView> {
  const membership = await requireActiveMembership(deps.db, userId, orgId);
  await requireChannelAccess(deps.db, userId, orgId, input.channelId);
  if (input.scope === "team") await requireHandbookWriter(deps.db, userId, orgId);
  const m = await getMessage(deps.db, orgId, input.messageId);
  if (!m || m.deletedAt || m.channelId !== input.channelId) {
    throw new NotFoundError("Message not found", "message.not_found");
  }
  const meta = (m.meta ?? {}) as Record<string, unknown>;
  if (isConfidential(meta) || "sealedBody" in meta) {
    throw new ForbiddenError("A confidential message stays in its thread", "brain.confidential");
  }
  const [channel] = await deps.db
    .select({ name: channels.name, kind: channels.kind })
    .from(channels)
    .where(eq(channels.id, m.channelId));
  const [author] =
    m.authorType === "agent" && m.authorAgentId
      ? await deps.db.select({ name: agents.name }).from(agents).where(eq(agents.id, m.authorAgentId))
      : m.authorUserId
        ? await deps.db.select({ name: users.name }).from(users).where(eq(users.id, m.authorUserId))
        : [];
  const words = readableBody(m.body, meta).trim();
  const locale = await personLocale(deps.db, userId);
  const vars = {
    who: author?.name ?? serverText(locale, "secondBrain.capture.someone"),
    channel: channel?.name ?? "",
    date: m.createdAt.toISOString().slice(0, 10),
  };
  const direct = channel?.kind === "dm" || !channel?.name;
  const said = serverText(locale, direct ? "secondBrain.capture.fromDirect" : "secondBrain.capture.fromChannel", vars);
  const own = input.note?.trim();
  const row = await insertNote(deps.db, orgId, userId, {
    scope: input.scope ?? "personal",
    kind: meta.voice ? "voice" : "message",
    via: "chat",
    body: [own, words, `— ${said}`].filter(Boolean).join("\n\n"),
    source: { messageId: m.id, channelId: m.channelId },
  });
  await brainChanged(deps.pubsub, orgId, row.scope as BrainNoteScope, userId);
  return noteView(row, [], userId, membership, true);
}
