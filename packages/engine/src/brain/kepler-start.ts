import { eq, schema } from "@cyryx-orbit/db";
import { reachesAgent } from "../audience";
import { deliverNotice, publishDelivery } from "../delivery";
import { openPersonAgentDm } from "../dms";
import { NotFoundError } from "../errors";
import { firstName } from "../format";
import type { Notice } from "../notices";
import { personLocale } from "../requester";
import { rightHandId } from "../right-hand";
import { assertCanWork } from "../standing";
import { HANDBOOK_INBOX, requireHandbookWriter } from "./handbook";
import type { BrainDeps } from "./notes";

const { users } = schema;

/*
 * Building the Handbook with Kepler (ADR 0310, addendum of 2026-12-09): someone who has never written a team handbook
 * answers a few questions about the company, and Kepler, the workspace's right hand, reads the website and what the
 * team connected, then drafts the first pages in the Inbox folder for that person to review. It starts as a notice in
 * the person's DM with Kepler, the way a first delivery does (`first-delivery.ts`): the run answers for that person,
 * and Kepler's reply is what they read.
 */

/** The questions, in the order the apps ask them. Every answer is optional; one is enough to start. */
export const HANDBOOK_QUESTIONS = ["what", "customers", "work", "tools", "first"] as const;
export type HandbookQuestion = (typeof HANDBOOK_QUESTIONS)[number];

/** What each question asks, as Kepler reads it (the apps ask it in the person's language). */
const ASKED: Record<HandbookQuestion, string> = {
  what: "What the company does",
  customers: "Who its customers are",
  work: "How the team works (its main processes)",
  tools: "The tools and rules the team uses",
  first: "What every new person should know first",
};

export interface HandbookStartInput {
  answers: Partial<Record<HandbookQuestion, string>>;
  website?: string | null;
}

/** Most an answer keeps. */
export const HANDBOOK_ANSWER_MAX = 2000;

/** A website as a link Kepler may open: http(s) only, a bare domain read as https. Null otherwise. */
export function handbookWebsite(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname.includes(".")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** The answers the person gave, trimmed and cut, in the questions' order. */
export function handbookAnswers(input: HandbookStartInput["answers"]): [HandbookQuestion, string][] {
  return HANDBOOK_QUESTIONS.flatMap((q) => {
    const text = (input[q] ?? "").trim().slice(0, HANDBOOK_ANSWER_MAX);
    return text ? [[q, text] as [HandbookQuestion, string]] : [];
  });
}

/** Kepler's brief: the person's answers, the website, and how to draft the first pages. */
export function handbookStartBrief(input: {
  person: string;
  locale: string;
  answers: [HandbookQuestion, string][];
  website: string | null;
}): string {
  const { person } = input;
  const answers = input.answers.map(([q, text]) => `${ASKED[q]}:\n${text}`).join("\n\n");
  return [
    `${person} asked you to build the team's Handbook with them: the pages every person and agent here reads to know how this company works. They answered a few questions; build the first pages from them now, with your tools.`,
    answers
      ? `What ${person} answered:\n\n${answers}`
      : `${person} answered no question: start from what you can read.`,
    input.website
      ? `The company's website: ${input.website}. Read it (its home page and the pages about the company, its products and its customers).`
      : "They gave no website.",
    "Also look for what the team already wrote: search the Handbook first (search_wiki), so you never repeat a page that exists, then the files and the apps connected here that you can reach.",
    `Then write 4 to 6 short pages with create_wiki_page, all in the folder «${HANDBOOK_INBOX}», in ${person}'s language (their app is in ${input.locale}): a page about the company, one about its customers, one about how the team works, one about its tools and rules, one for a new person's first week, and one more only if what you read calls for it. Each page holds only what you read or what they answered, says where it came from, and marks what you are unsure of as a question for them.`,
    `Then tell ${person} in ONE message, in their language: which pages you wrote, each by its title, what you couldn't find, and that the pages wait in the ${HANDBOOK_INBOX} folder for them to review, correct and move. Nothing outside the Handbook changes: anything to send or change elsewhere waits on them as an approval.`,
    "Don't pass on this turn: they are waiting for it.",
  ].join("\n\n");
}

/**
 * Starts building the Handbook with Kepler: the person must edit the Handbook and reach Kepler, and the workspace must
 * be working. Delivers the brief as a `handbook_start` notice into the person's DM with Kepler, in one transaction,
 * published after it. Returns the DM, for the apps to open.
 */
export async function startHandbookWithKepler(
  deps: BrainDeps,
  userId: string,
  orgId: string,
  input: HandbookStartInput,
): Promise<{ channelId: string; agentId: string }> {
  const { db } = deps;
  await requireHandbookWriter(db, userId, orgId);
  const agentId = await rightHandId(db, orgId);
  if (!agentId || !(await reachesAgent(db, orgId, agentId, userId))) {
    throw new NotFoundError("Kepler isn't here", "brain.no_kepler");
  }
  await assertCanWork(db, orgId, agentId);
  const [locale, person] = await Promise.all([
    personLocale(db, userId),
    db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .then((r) => r[0]?.name ?? ""),
  ]);
  const name = firstName(person) || "The person";
  const notice: Notice = {
    kind: "handbook_start",
    from: `${name} is building the Handbook with you`,
    text: handbookStartBrief({
      person: name,
      locale,
      answers: handbookAnswers(input.answers),
      website: handbookWebsite(input.website),
    }),
    refs: { personId: userId },
  };
  const delivered = await db.transaction(async (tx) => {
    const dm = await openPersonAgentDm(tx, orgId, userId, agentId);
    const out = await deliverNotice(tx, {
      orgId,
      agentId,
      channelId: dm.id,
      threadId: null,
      hop: 0,
      stretchId: null,
      notice,
      trigger: "dm",
    });
    return { dm, out };
  });
  await publishDelivery(deps.pubsub, delivered.out).catch(() => {});
  return { channelId: delivered.dm.id, agentId };
}
