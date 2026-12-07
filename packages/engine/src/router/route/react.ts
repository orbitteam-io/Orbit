import { addAgentReaction, isValidReaction, normalizeReaction } from "../../context/feedback";
import type { Message } from "../../messages";
import { bareEmoji, socialReaction } from "../social";
import type { RoutingResult } from "../types";
import type { Conversation } from "./conversation";
import { reactedLately } from "./reads";
import { ALWAYS_WORTH_IT, ANSWERS_SOMEONE, GREETING_MARKS } from "./rules";
import type { RouteResult, RouterDeps } from "./types";

/** The reaction a social message gets: the step's choice (`social`), else `socialReaction`'s, normalized. */
export function socialEmojiOf(decided: RoutingResult | null, saidText: string): string {
  let emoji: string | null;
  if (decided?.social) emoji = decided.social.react ? decided.social.emoji : "";
  else emoji = socialReaction(saidText);
  return emoji ? normalizeReaction(emoji) : "";
}

/**
 * A social message nobody answers (a greeting, good night, thanks, an ok) gets one agent's reaction. Who reacts: the
 * agent it speaks to, else the one that just answered this person here, else for a congratulation to the room the
 * agent they talk with, else the best placed agent. A greeting to the room gets none, and thanks, an ok or affection
 * are always for someone, so then nobody. One per `SOCIAL_REACTION_WINDOW_MS` per person here, besides a thanks, an
 * ok or a congratulation for one agent. Never between people, never on an agent's message.
 */
export async function reactToSocial(input: {
  deps: Pick<RouterDeps, "db" | "pubsub">;
  message: Pick<Message, "id" | "orgId" | "channelId" | "authorUserId">;
  byAgent: boolean;
  talk: Conversation;
  decided: RoutingResult | null;
  /** The agent a rule held back for a social message: the one it was meant for reacts. */
  heldFor: string | null;
}): Promise<RouteResult["reacted"]> {
  const { deps, message, talk, decided } = input;
  if (input.byAgent || talk.toPerson || talk.peopleTalking) return undefined;
  const reaction = socialEmojiOf(decided, talk.saidText);
  if (!isValidReaction(reaction)) return undefined;
  const bare = bareEmoji(reaction);
  const named = talk.address.filter((n) => n.agent && talk.isCandidate(n.id));
  const forOne =
    (decided?.addressee && talk.isCandidate(decided.addressee) ? decided.addressee : null) ??
    (named.length === 1 ? named[0]?.id : null) ??
    talk.thankedAgent() ??
    input.heldFor;
  let agentId: string | null | undefined = forOne;
  if (!agentId && !ANSWERS_SOMEONE.has(reaction) && !GREETING_MARKS.has(bare)) {
    const scored = decided?.agents ?? [];
    agentId =
      (talk.isCandidate(talk.talkingWith) ? talk.talkingWith : null) ??
      talk.bestPlaced(
        (id) => Math.max(0, ...scored.filter((a) => a.agentId === id).map((a) => a.score)),
        decided?.best,
      );
  }
  if (!agentId) return undefined;
  const worthIt = !!forOne && ALWAYS_WORTH_IT.has(bare);
  if (!worthIt && (await reactedLately(deps.db, message))) return undefined;
  try {
    // The person sees it live on their own message, so an inbox line about it would be noise. A reaction is
    // cosmetic: one that fails never fails the routing.
    await addAgentReaction(deps.db, { orgId: message.orgId, agentId, messageId: message.id, reaction }, deps.pubsub, {
      notify: false,
    });
    return { agentId, reaction };
  } catch {
    return undefined;
  }
}
