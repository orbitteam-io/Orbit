import type { ApprovalView } from "../approvals";
import type { BlockStateView } from "../block-state";
import type { ChoicesView, PollView } from "../blocks";
import type { BrowserHandoffView } from "../browser/handoff";
import type { CalendarProposalView } from "../calendar";
import type { CodeSuggestion } from "../code-suggestions";
import type { FeedbackOfferView } from "../feedback-offers";
import type { AgentQuestion } from "../questions";
import type { SecretRequestView } from "../secrets";
import type { TeamProposalCard } from "../team-proposals";
import type { InThread, OfRun, OnMessage } from "./place";

/** What a memory tool changed, for the "memory updated" card; kept on the reply as `meta.memoryUpdates`. */
export interface MemoryUpdate {
  action: "remembered" | "forgot" | "updated" | "proposed";
  itemId: string;
  text: string;
  previousText?: string | null;
  requestedByUserId: string;
  /** How to undo it: `POST /api/app/organizations/{orgId}/memories/{itemId}/revert`. A proposal has none. */
  undo?: { method: "POST"; path: string };
  /** A proposal: the one the card accepts in place (its first), for apps that read only this. */
  proposalId?: string;
  /** A proposal: every one on the card, one per agent and kind of change. */
  proposalIds?: string[];
  /** A proposal: whether whoever asked may decide one. */
  canDecide?: boolean;
  /** The words the apps say it with (`memory.remembered`, `.updated`, `.forgot`, `.proposed`), filled by `params`. */
  code?: string;
  params?: { text: string; previousText?: string | null };
}

/** An agent changed what it remembers because a person asked, with a way to undo it. */
export type MemoryUpdatedEvent = OfRun & {
  type: "memory.updated";
  update: MemoryUpdate;
};

/** An agent asked a person something (`ask_user`), or that question was answered or ran out of time. */
export type QuestionEvent = InThread & {
  type: "question.asked" | "question.answered";
  question: AgentQuestion;
};

/** An agent asked a person for a secret its computer needs (ADR 0027), or that ask closed. The value never goes out. */
export type SecretEvent = InThread & {
  type: "secret.requested" | "secret.updated";
  secretRequest: SecretRequestView;
};

/** Someone took over an agent's browser, or gave it back (ADR 0040 §6); the card is `meta.browserHandoff`. */
export type BrowserHandoffEvent = InThread & {
  type: "browser.handoff.updated";
  handoff: BrowserHandoffView;
};

/** A sensitive action waits on a person (`approval.created`), or was decided or ran out of time (`approval.decided`). */
export type ApprovalEvent = {
  type: "approval.created" | "approval.decided";
  channelId: string;
  approval: ApprovalView;
};

/** A vote was cast, or the poll closed (ADR 0113). */
export type PollEvent = {
  type: "poll.updated";
  channelId: string;
  poll: PollView;
};

/** Someone changed what a live block shows to everyone (ADR 0113); the highest `rev` wins. */
export type BlockStateEvent = {
  type: "block.state";
  channelId: string;
  block: BlockStateView;
};

/** A card of choices got its answer (ADR 0124). */
export type ChoicesEvent = {
  type: "choices.updated";
  channelId: string;
  choices: ChoicesView;
};

/** The card of an agent's event proposal after it was confirmed or put away (`meta.calendarProposal`). */
export type CalendarProposalEvent = OnMessage & {
  type: "calendar.proposal.updated";
  proposal: CalendarProposalView;
};

/** The reply's card of a suggested code session, opened, kept in the chat, or waiting again (ADR 0215 §11). */
export type CodeSuggestionEvent = OnMessage & {
  type: "code.suggestion";
  suggestion: CodeSuggestion;
};

/**
 * What changed on the card (`meta.actionCard`) of an agent's proposal of a new agent, once decided (ADR 0081). The
 * draft stays on the message, since its instructions alone can outgrow a NOTIFY payload.
 */
export type AgentProposalEvent = OnMessage & {
  type: "agent.proposal.updated";
  state: "pending" | "creating" | "created" | "denied" | "superseded";
  agentId: string | null;
  decidedByUserId: string | null;
  decidedAt: string | null;
  /** When it went to the people who may create agents ("Pedir a um admin", ADR 0137). */
  askedAt?: string;
  /** Made in one click: the parts of its draft it was given, by id. */
  applied?: { channelIds: string[]; connectionIds: string[]; mailAccountIds: string[] };
  /** The routine made along with it. */
  routineId?: string | null;
};

/** The right hand's team card as it is now, after it was made, failed, adjusted, dismissed, undone or replaced. */
export type TeamProposalEvent = OnMessage & {
  type: "team.proposal.updated";
  card: TeamProposalCard;
};

/** The right hand's card for an action of the catalog, as it is now: applied, dismissed, or sent to whoever may. */
export type ActionCardEvent = OnMessage & {
  type: "action_card.updated";
  card: Record<string, unknown>;
};

/** A card waiting on one of the person's own devices ended or changed: the message's `meta.deviceWait` now. */
export type DeviceWaitEvent = OnMessage & {
  type: "device_wait.updated";
  deviceWait: Record<string, unknown>;
};

/** A report an agent offered was sent or put away (ADR 0160 §12): the message's `meta.feedbackOffer` now. */
export type FeedbackOfferEvent = OnMessage & {
  type: "feedback_offer.updated";
  offer: FeedbackOfferView;
};

/** The right hand looked at a card for someone (ADR 0139): its `meta.actionCard.delegate` now, null with nothing to say. */
export type CardDelegateEvent = OnMessage & {
  type: "card.delegate";
  delegate: Record<string, unknown> | null;
};

export type CardEvent =
  | MemoryUpdatedEvent
  | QuestionEvent
  | SecretEvent
  | BrowserHandoffEvent
  | ApprovalEvent
  | PollEvent
  | BlockStateEvent
  | ChoicesEvent
  | CalendarProposalEvent
  | CodeSuggestionEvent
  | AgentProposalEvent
  | TeamProposalEvent
  | ActionCardEvent
  | DeviceWaitEvent
  | FeedbackOfferEvent
  | CardDelegateEvent;
