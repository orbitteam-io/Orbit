import type { PubSub, RateLimiter } from "@cyryx-orbit/adapters";
import { and, type Database, desc, eq, gt, isNull, or, schema } from "@cyryx-orbit/db";
import { serverText } from "@cyryx-orbit/i18n";
import { isAppLocale } from "@cyryx-orbit/i18n/locale";
import { decideApproval } from "../approvals";
import { type ArtifactDeps, getArtifact } from "../artifacts";
import { answerChoices, votePoll } from "../blocks";
import { confirmCalendarProposal, dismissCalendarProposal } from "../calendar";
import { zoneOf } from "../context";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { fileIdsOf } from "../messages";
import { answerQuestion } from "../questions";
import { surfaceApprovalText } from "./approval-text";

/**
 * Picking an option from an outside chat (ADR 0187 addendum of 2026-12-10). A chat app has no card to tap, so what an
 * agent asks with a few options goes out as a numbered list, and a reply that is only one of those numbers is the
 * person's pick: answered by the app's own call, as that person, with its checks. Nothing new is stored: the number is
 * read against the newest reply to this link that still asks, which the surface's deliveries already keep.
 */

const { agentQuestions, calendarProposals, choiceAnswers, messages, pollVotes, polls, surfaceDeliveries } = schema;

/** Fewer than two is no choice; more than this is too long a list to read in a chat. */
export const SURFACE_PICK_MIN = 2;
export const SURFACE_PICK_MAX = 10;
/** A number reads as a pick only against what was asked this recently. */
export const SURFACE_PICK_WINDOW_MS = 24 * 3600_000;
/** How many recent replies to the link are looked through for one that still asks. */
const RECENT_REPLIES = 10;

export type SurfaceAsk = {
  kind: "question" | "choices" | "poll" | "event" | "approval";
  /** The question's, card's, poll's or proposal's id. */
  id: string;
  options: string[];
  /** What the reply says instead of its stored body: an event proposal's line, in the person's words and zone. */
  line: string | null;
};

type AskedMessage = { id: string; meta: Record<string, unknown> };

const fits = (options: readonly string[]) =>
  options.length >= SURFACE_PICK_MIN && options.length <= SURFACE_PICK_MAX && options.every((o) => o.trim() !== "");

const localeOf = (locale: string) => (isAppLocale(locale) ? locale : "en");

/**
 * What `m` still asks this person with a few options, or null: an open `ask_user` question with choices that is for
 * them or anyone, a choice card of one question nobody answered, a poll of one pick each that is open and that they
 * haven't voted in, or an event proposal they asked for that waits. `artifacts` absent: cards and polls are not read.
 */
export async function openAskOf(
  deps: { db: Database; artifacts?: ArtifactDeps },
  orgId: string,
  m: AskedMessage,
  userId: string,
  locale: string,
): Promise<SurfaceAsk | null> {
  const { db } = deps;
  const meta = m.meta;
  if (typeof meta.approvalId === "string") {
    const code = localeOf(locale);
    const line = await surfaceApprovalText(db, orgId, meta.approvalId, userId, code);
    return line
      ? {
          kind: "approval",
          id: meta.approvalId,
          options: [
            serverText(code, "chat.body.surfaceApproval.approve"),
            serverText(code, "chat.body.surfaceApproval.refuse"),
          ],
          line,
        }
      : null;
  }
  if (typeof meta.questionId === "string") {
    const [q] = await db
      .select()
      .from(agentQuestions)
      .where(
        and(
          eq(agentQuestions.orgId, orgId),
          eq(agentQuestions.id, meta.questionId),
          eq(agentQuestions.status, "open"),
          gt(agentQuestions.expiresAt, new Date()),
          or(isNull(agentQuestions.requestedForUserId), eq(agentQuestions.requestedForUserId, userId)),
        ),
      );
    const options = q?.choices ?? [];
    return q && fits(options) ? { kind: "question", id: q.id, options, line: null } : null;
  }
  if (typeof meta.calendarProposalId === "string") {
    const [p] = await db
      .select()
      .from(calendarProposals)
      .where(
        and(
          eq(calendarProposals.orgId, orgId),
          eq(calendarProposals.id, meta.calendarProposalId),
          eq(calendarProposals.status, "pending"),
          eq(calendarProposals.requesterUserId, userId),
        ),
      );
    if (!p) return null;
    const code = localeOf(locale);
    const zone = await zoneOf(db, orgId, userId);
    const when = new Intl.DateTimeFormat(code, {
      timeZone: zone,
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
    }).formatRange(p.startAt, p.endAt);
    return {
      kind: "event",
      id: p.id,
      options: [serverText(code, "chat.body.surfacePickAddEvent"), serverText(code, "chat.body.surfacePickSkipEvent")],
      line: serverText(code, "chat.body.surfacePickEvent", { title: p.title, when }),
    };
  }
  if (!deps.artifacts) return null;
  for (const id of fileIdsOf(meta)) {
    const a = await getArtifact(deps.artifacts, { type: "person", userId }, orgId, id).catch(() => null);
    if (!a) continue;
    if (a.kind === "choices" && a.content.kind === "choices") {
      const [only, ...more] = a.content.questions;
      if (!only || more.length > 0) return null;
      const options = only.options.map((o) => o.label);
      const [answered] = await db
        .select({ id: choiceAnswers.artifactId })
        .from(choiceAnswers)
        .where(eq(choiceAnswers.artifactId, a.id))
        .limit(1);
      return fits(options) && !answered ? { kind: "choices", id: a.id, options, line: null } : null;
    }
    if (a.kind === "poll" && a.content.kind === "poll") {
      const { options, multiple } = a.content;
      if (multiple || !fits(options)) return null;
      const [open] = await db
        .select({ id: polls.artifactId })
        .from(polls)
        .where(and(eq(polls.artifactId, a.id), isNull(polls.closedAt), gt(polls.closesAt, new Date())));
      const [voted] = await db
        .select({ id: pollVotes.artifactId })
        .from(pollVotes)
        .where(and(eq(pollVotes.artifactId, a.id), eq(pollVotes.userId, userId)))
        .limit(1);
      return open && !voted ? { kind: "poll", id: a.id, options, line: null } : null;
    }
  }
  return null;
}

/** The option a reply picks: only a number, maybe with a dot or a bracket after it ("2", "2.", "2)"). */
export function pickedNumber(text: string | null | undefined): number | null {
  const match = /^\s*(\d{1,2})\s*[.)]?\s*$/.exec(text ?? "");
  return match ? Number(match[1]) : null;
}

export type SurfacePickDeps = {
  db: Database;
  pubsub: PubSub;
  artifacts: ArtifactDeps;
  /** Remembers a pick's message id for a day, so a resend of the same message isn't read again as words. */
  rateLimiter?: RateLimiter;
  judge?: Parameters<typeof answerChoices>[0]["judge"];
  talker?: Parameters<typeof answerChoices>[0]["talker"];
};

export type SurfacePicked = { kind: SurfaceAsk["kind"]; messageId: string | null } | { kind: "late" };

/**
 * A reply that is only a number, read as a pick of the newest reply to this link that still asks with that many
 * options. Null when it is no pick (posted as words, as before). `late`: the pick lost to another answer at the same
 * moment, or is a resend of one already taken; nothing more is done.
 */
export async function pickFromSurface(
  deps: SurfacePickDeps,
  input: {
    orgId: string;
    link: { id: string; userId: string };
    text: string | null | undefined;
    locale: string;
    clientId: string;
    /** The surface it came through, recorded with an approval decided from it. */
    surface: string;
    /** The meta a typed message from this link carries (`via`…): a card's answer is sent with it, as words are. */
    meta: Record<string, unknown>;
  },
): Promise<SurfacePicked | null> {
  const n = pickedNumber(input.text);
  if (n === null || n < 1) return null;
  const { orgId, link } = input;
  const recent = await deps.db
    .select({ messageId: surfaceDeliveries.messageId, createdAt: surfaceDeliveries.messageCreatedAt })
    .from(surfaceDeliveries)
    .where(
      and(
        eq(surfaceDeliveries.orgId, orgId),
        eq(surfaceDeliveries.linkId, link.id),
        eq(surfaceDeliveries.kind, "reply"),
        // Sent, or still on its way: one that fell back to the app was never read here.
        or(isNull(surfaceDeliveries.outcome), eq(surfaceDeliveries.outcome, "sent")),
        gt(surfaceDeliveries.createdAt, new Date(Date.now() - SURFACE_PICK_WINDOW_MS)),
      ),
    )
    .orderBy(desc(surfaceDeliveries.createdAt))
    .limit(RECENT_REPLIES);
  const resent = async () => {
    if (!deps.rateLimiter) return false;
    const taken = await deps.rateLimiter.consume(`surface:pick:${input.clientId}`, {
      limit: 1,
      windowMs: SURFACE_PICK_WINDOW_MS,
    });
    return !taken.allowed;
  };
  // Taken for every number: a first read that turned out to be words is found as a message before this on a resend.
  if (await resent()) return { kind: "late" };
  for (const { messageId } of recent) {
    if (!messageId) continue;
    const [m] = await deps.db
      .select({ id: messages.id, meta: messages.meta })
      .from(messages)
      .where(and(eq(messages.orgId, orgId), eq(messages.id, messageId), isNull(messages.deletedAt)))
      .limit(1);
    const ask = m ? await openAskOf(deps, orgId, m, link.userId, input.locale) : null;
    if (!ask) continue;
    // A number past the list is words, not a pick: the agent reads it as the person wrote it.
    if (n > ask.options.length) return null;
    return answerAsk(deps, orgId, link.userId, ask, n - 1, input).catch((error: unknown) => {
      if (error instanceof ConflictError || isClosed(error)) return { kind: "late" as const };
      throw error;
    });
  }
  return null;
}

/** Already answered, decided or closed: the app's calls say so with these. */
function isClosed(error: unknown) {
  return (
    (error instanceof ValidationError &&
      (error.code === "poll.closed" || /already (answered|decided)/i.test(error.message))) ||
    error instanceof NotFoundError ||
    error instanceof ForbiddenError
  );
}

async function answerAsk(
  deps: SurfacePickDeps,
  orgId: string,
  userId: string,
  ask: SurfaceAsk,
  index: number,
  input: { clientId: string; meta: Record<string, unknown>; surface: string },
): Promise<SurfacePicked> {
  switch (ask.kind) {
    case "question":
      await answerQuestion(deps, userId, orgId, ask.id, { choice: ask.options[index] });
      return { kind: ask.kind, messageId: null };
    case "choices": {
      const reply = { ...deps.artifacts, pubsub: deps.pubsub, judge: deps.judge, talker: deps.talker };
      const { message } = await answerChoices(reply, userId, orgId, ask.id, {
        picks: [index],
        clientId: input.clientId,
        from: { origin: "surface", meta: input.meta },
      });
      return { kind: ask.kind, messageId: message.id };
    }
    case "poll":
      await votePoll(deps.artifacts, userId, orgId, ask.id, [index]);
      return { kind: ask.kind, messageId: null };
    case "approval":
      await decideApproval(deps, userId, orgId, ask.id, {
        decision: index === 0 ? "approve" : "refuse",
        surface: input.surface,
      });
      return { kind: ask.kind, messageId: null };
    case "event":
      if (index === 0) await confirmCalendarProposal(deps, userId, orgId, ask.id);
      else await dismissCalendarProposal(deps, userId, orgId, ask.id);
      return { kind: ask.kind, messageId: null };
  }
}
