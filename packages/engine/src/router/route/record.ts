import { type Database, schema } from "@cyryx-orbit/db";
import { createAgentRuns } from "../../dispatch";
import type { Message } from "../../messages";
import { LEAD } from "../../reply-policy";
import { needGateOf, type RouterPolicy } from "../select";
import type { RoutingResult } from "../types";
import type { Choice } from "./choose";
import { DEFAULT_CAP, FOLLOW_UP, UNDER_NEED_GATE } from "./rules";

const decisions = schema.routingDecisions;

type Decided = Pick<Message, "id" | "orgId" | "channelId">;

/**
 * Stores a decision unless one exists for the message already. Whether this one was stored: a false means another
 * worker routed the message first.
 */
export async function storeDecision(
  db: Database,
  message: Decided,
  row: Omit<typeof decisions.$inferInsert, "orgId" | "channelId" | "messageId">,
): Promise<boolean> {
  const stored = await db
    .insert(decisions)
    .values({ orgId: message.orgId, channelId: message.channelId, messageId: message.id, ...row })
    .onConflictDoNothing()
    .returning({ id: decisions.id });
  return stored.length > 0;
}

/**
 * Why the agents chosen got the message, or why nobody did, as the receipt shows it. The markers come first:
 * `reply-policy.ts` reads a leading `LEAD` as the lead's turn and a leading `FOLLOW_UP` as addressed, and a step's
 * own words come only after its name, so no model can write a marker.
 */
export function reasonOf(input: {
  choice: Choice;
  decided: RoutingResult;
  policy: RouterPolicy;
  forPeople: boolean;
  mayPass: boolean;
  soleMember: boolean;
  stepName: string;
}): string | null {
  const { choice, decided } = input;
  const { fallback } = choice;
  const nobody = choice.chosen.length === 0;
  const parts: (string | null)[] = [
    choice.led ? LEAD : null,
    (choice.followUp && choice.selected.length > 0) || (fallback === "talk" && !input.mayPass) ? FOLLOW_UP : null,
    fallback === "alone" ? "alone" : fallback ? "default" : null,
    fallback === "talk" ? "talking to" : fallback && !choice.led ? "best" : null,
    choice.followUp && choice.resumes && choice.selected.length > 0 ? "last talked to" : null,
    choice.duplicate ? "already answered by another agent" : null,
    input.forPeople ? "for people" : choice.heldBack ? "held back" : null,
    // Why nobody got it when no marker above says so: the need score decided, or the hour's cap did.
    nobody &&
    !choice.duplicate &&
    !input.forPeople &&
    !choice.heldBack &&
    decided.needsAgent !== undefined &&
    decided.needsAgent < needGateOf(input.policy, input.soleMember)
      ? UNDER_NEED_GATE
      : null,
    nobody && choice.capped ? DEFAULT_CAP : null,
    decided.reason ? `${decided.decidedBy?.step ?? input.stepName}: ${decided.reason}` : null,
  ];
  return parts.filter(Boolean).join("; ").slice(0, 1000) || null;
}

/** Stores the decision and starts the chosen agents' runs in one transaction; null when another worker was first. */
export function storeAndStart(
  db: Database,
  message: Message,
  row: Omit<typeof decisions.$inferInsert, "orgId" | "channelId" | "messageId">,
  chosen: string[],
  routerMs: () => number,
) {
  return db.transaction(async (tx) => {
    const [decision] = await tx
      .insert(decisions)
      .values({ orgId: message.orgId, channelId: message.channelId, messageId: message.id, ...row })
      .onConflictDoNothing()
      .returning({ id: decisions.id });
    if (!decision) return null;
    return createAgentRuns(tx, message, chosen, "router", {
      joinChannelRun: message.authorType === "person",
      routerMs: routerMs(),
    });
  });
}
