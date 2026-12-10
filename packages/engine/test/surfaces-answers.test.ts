import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { createMemoryRateLimiter } from "@cyryx-orbit/adapters";
import { and, eq, schema } from "@cyryx-orbit/db";
import {
  claimLink,
  confirmLink,
  createArtifact,
  insertMessage,
  keplerFor,
  listSurfaceDeliveries,
  mintLinkCode,
  openPersonAgentDm,
  postFromSurface,
  queueSurfaceDelivery,
  type SurfaceInboundDeps,
  setSurface,
} from "../src";
import { pickedNumber } from "../src/surfaces/answers";
import { shownAsIs } from "../src/surfaces/approval-text";
import { surfaceRefusalClass } from "../src/surfaces/turn";
import { whatsappTextOf } from "../src/surfaces/whatsapp";
import { addMember, type Fixture, setup } from "./fixtures";

/** Picking an option from an outside chat by its number (ADR 0187 addendum of 2026-12-10). */

const { agentQuestions, agentRuns, calendarProposals, choiceAnswers, messages, pollVotes, polls, surfaceDeliveries } =
  schema;

// The first setup builds the database in memory, which a cold run takes longer than the default for.
setDefaultTimeout(30_000);

let f: Fixture;
beforeEach(async () => {
  f = await setup({ rightHand: true });
  setSurface({
    id: "example chat",
    name: "Example Chat",
    openUrl: "https://chat.example.com/open?text={text}",
    only: null,
  });
});
afterEach(async () => {
  setSurface(null);
  await f.close();
});

const SENDER = "sender-4004";
const limiter = createMemoryRateLimiter();
const deps = (): SurfaceInboundDeps => ({
  db: f.db,
  pubsub: f.pubsub,
  judge: f.context.judge,
  artifacts: f.artifactDeps,
  voice: null,
  rateLimiter: limiter,
});

async function link() {
  const { code } = await mintLinkCode(f.db, f.owner.id, f.org.id);
  const { link } = await claimLink(
    { db: f.db },
    { externalId: SENDER, display: "+1 555 0100", profileName: "Ana", code },
  );
  const view = await confirmLink({ db: f.db }, f.owner.id, link.id);
  await f.db.delete(surfaceDeliveries);
  return view;
}

async function kepler() {
  const agent = await keplerFor(f.db, f.org.id);
  if (!agent) throw new Error("no right hand");
  return agent;
}

/** A surface turn of the right hand: the person's message through the link, and the run on it. */
async function turn(linkId: string) {
  const dm = await openPersonAgentDm(f.db, f.org.id, f.owner.id, (await kepler()).id);
  const asked = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: dm.id,
    author: { type: "person", userId: f.owner.id },
    body: "help me decide",
    meta: { via: { kind: "surface", surface: "example chat", linkId } },
  });
  const [run] = await f.db
    .insert(agentRuns)
    .values({
      orgId: f.org.id,
      agentId: (await kepler()).id,
      channelId: dm.id,
      threadRootId: asked.id,
      triggerMessageId: asked.id,
      trigger: "dm",
      hop: 1,
      status: "waiting_input",
    })
    .returning();
  if (!run) throw new Error("no run");
  return { dm, run };
}

/** The right hand's reply in the run, queued for the surface. */
async function reply(run: { id: string; channelId: string }, body: string, meta: Record<string, unknown> = {}) {
  const m = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: run.channelId,
    author: { type: "agent", agentId: (await kepler()).id, runId: run.id, hop: 1 },
    body,
    meta,
  });
  expect(await queueSurfaceDelivery(f.db, f.org.id, m.id)).toBe(true);
  return m;
}

async function question(run: { id: string; channelId: string }, choices: string[], forUserId: string | null = null) {
  const [q] = await f.db
    .insert(agentQuestions)
    .values({
      orgId: f.org.id,
      runId: run.id,
      agentId: (await kepler()).id,
      channelId: run.channelId,
      toolUseId: crypto.randomUUID(),
      text: "Which format?",
      choices,
      requestedForUserId: forUserId,
      expiresAt: new Date(Date.now() + 3_600_000),
    })
    .returning();
  if (!q) throw new Error("no question");
  return q;
}

const send = (text: string, inboundId: string = crypto.randomUUID()) =>
  postFromSurface(deps(), { externalId: SENDER, inboundId, text, files: [] });

const agentActor = async (run: { id: string; channelId: string }) => ({
  type: "agent" as const,
  agentId: (await kepler()).id,
  channelId: run.channelId,
  runId: run.id,
});

test("only a number, with at most a dot or a bracket, is a pick", () => {
  expect(["2", " 2 ", "2.", "2)", "10"].map(pickedNumber)).toEqual([2, 2, 2, 2, 10]);
  expect(["two", "2 please", "#2", "2,5", "", "123"].map(pickedNumber)).toEqual([null, null, null, null, null, null]);
});

test("a question's choices go out numbered with no card, and a number answers it as the person's pick", async () => {
  const { id } = await link();
  const { run } = await turn(id);
  const q = await question(run, ["PDF", "Sheet", "Slides"]);
  await reply(run, "Which format?", { questionId: q.id });

  const [listed] = await listSurfaceDeliveries({ db: f.db, pubsub: f.pubsub, artifacts: f.artifactDeps }, 10);
  expect(listed).toMatchObject({ choices: ["PDF", "Sheet", "Slides"], card: null });
  if (!listed) throw new Error("not listed");
  expect(whatsappTextOf(listed)).toBe(
    "Which format?\n\n1. PDF\n2. Sheet\n3. Slides\n\nResponda com o número da opção.",
  );

  const before = await f.db.select().from(messages);
  expect(await send("2")).toMatchObject({ status: "posted", messageId: null });
  const [answered] = await f.db.select().from(agentQuestions).where(eq(agentQuestions.id, q.id));
  expect(answered).toMatchObject({ status: "answered", answer: "Sheet", answeredByUserId: f.owner.id });
  // Like a tap on the card: no message of its own.
  expect(await f.db.select().from(messages)).toHaveLength(before.length);
});

test("a number past the list, words, or a question for someone else is a message as before", async () => {
  const { id } = await link();
  const { run } = await turn(id);
  const q = await question(run, ["PDF", "Sheet"]);
  await reply(run, "Which format?", { questionId: q.id });
  const past = await send("7");
  expect(past.status).toBe("posted");
  expect(past.messageId).not.toBeNull();
  // Typed words still answer the question as they always did, in their own words.
  const [byWords] = await f.db.select().from(agentQuestions).where(eq(agentQuestions.id, q.id));
  expect(byWords?.answer).toBe("7");

  const bea = await addMember(f.db, f.org.id, "member", "bea");
  const theirs = await question(run, ["Yes", "No"], bea.id);
  await reply(run, "Bea, can you?", { questionId: theirs.id });
  const notMine = await send("1");
  expect(notMine.messageId).not.toBeNull();
  const [still] = await f.db.select().from(agentQuestions).where(eq(agentQuestions.id, theirs.id));
  expect(still?.status).toBe("open");
});

test("the same pick sent twice is taken once; a second number after it is words", async () => {
  const { id } = await link();
  const { run } = await turn(id);
  const q = await question(run, ["PDF", "Sheet"]);
  await reply(run, "Which format?", { questionId: q.id });
  const inbound = crypto.randomUUID();
  expect((await send("1", inbound)).status).toBe("posted");
  expect(await send("1", inbound)).toMatchObject({ status: "duplicate", messageId: null });
  const [answered] = await f.db.select().from(agentQuestions).where(eq(agentQuestions.id, q.id));
  expect(answered?.answer).toBe("PDF");
  // Nothing open any more: a new "2" is the person's words.
  expect((await send("2")).messageId).not.toBeNull();
});

test("a choice card of one question is answered by number, as the person's reply sent from the surface", async () => {
  const { id } = await link();
  const { run } = await turn(id);
  const card = await createArtifact(f.artifactDeps, await agentActor(run), f.org.id, {
    title: "Next step",
    content: {
      kind: "choices",
      questions: [{ question: "Which way?", options: [{ label: "Fix" }, { label: "Wait" }] }],
    },
    channelId: run.channelId,
  });
  await reply(run, "Pick one.", { artifacts: [{ id: card.id, version: 1, title: card.title }] });
  const [listed] = await listSurfaceDeliveries({ db: f.db, pubsub: f.pubsub, artifacts: f.artifactDeps }, 10);
  expect(listed).toMatchObject({ choices: ["Fix", "Wait"], card: null });

  const posted = await send("2");
  expect(posted.status).toBe("posted");
  const [answer] = await f.db.select().from(choiceAnswers).where(eq(choiceAnswers.artifactId, card.id));
  expect(answer?.picks).toEqual([1]);
  const [m] = await f.db
    .select()
    .from(messages)
    .where(and(eq(messages.orgId, f.org.id), eq(messages.id, posted.messageId ?? "")));
  expect(m?.origin).toBe("surface");
  expect(m?.meta.via).toMatchObject({ kind: "surface", linkId: id });
  expect(m?.meta.choiceReply).toMatchObject({ id: card.id });
});

test("a card of several questions keeps its link to the app", async () => {
  const { id } = await link();
  const { run } = await turn(id);
  const card = await createArtifact(f.artifactDeps, await agentActor(run), f.org.id, {
    title: "Two things",
    content: {
      kind: "choices",
      questions: [
        { question: "A?", options: [{ label: "1" }, { label: "2" }] },
        { question: "B?", options: [{ label: "3" }, { label: "4" }] },
      ],
    },
    channelId: run.channelId,
  });
  await reply(run, "Two things.", { artifacts: [{ id: card.id, version: 1, title: card.title }] });
  const [listed] = await listSurfaceDeliveries({ db: f.db, pubsub: f.pubsub, artifacts: f.artifactDeps }, 10);
  expect(listed?.choices).toBeNull();
  expect(listed?.card?.kind).toBe("choices");
});

test("a poll of one pick takes the number as the person's vote; one of several picks is no pick", async () => {
  const { id } = await link();
  const { run } = await turn(id);
  const poll = async (multiple: boolean) => {
    const a = await createArtifact(f.artifactDeps, await agentActor(run), f.org.id, {
      title: "Lunch?",
      content: { kind: "poll", question: "Lunch?", options: ["Pizza", "Sushi"], multiple },
      channelId: run.channelId,
    });
    await f.db
      .insert(polls)
      .values({ artifactId: a.id, orgId: f.org.id, runId: run.id, closesAt: new Date(Date.now() + 3_600_000) });
    return a;
  };
  const many = await poll(true);
  await reply(run, "Vote.", { artifacts: [{ id: many.id, version: 1, title: many.title }] });
  expect((await send("1")).messageId).not.toBeNull();
  expect(await f.db.select().from(pollVotes)).toHaveLength(0);

  const one = await poll(false);
  await reply(run, "Vote.", { artifacts: [{ id: one.id, version: 1, title: one.title }] });
  expect(await send("2")).toMatchObject({ status: "posted", messageId: null });
  const votes = await f.db.select().from(pollVotes).where(eq(pollVotes.artifactId, one.id));
  expect(votes.map((v) => [v.userId, v.option])).toEqual([[f.owner.id, 1]]);
});

test("an event proposal goes out as a line in the person's words, and 2 sets it aside", async () => {
  const { id } = await link();
  const { run } = await turn(id);
  const [p] = await f.db
    .insert(calendarProposals)
    .values({
      orgId: f.org.id,
      agentId: (await kepler()).id,
      runId: run.id,
      requesterUserId: f.owner.id,
      channelId: run.channelId,
      title: "Design review",
      startAt: new Date("2030-03-04T15:00:00Z"),
      endAt: new Date("2030-03-04T16:00:00Z"),
    })
    .returning();
  if (!p) throw new Error("no proposal");
  await reply(run, "Event proposal: Design review", { calendarProposalId: p.id });
  const [listed] = await listSurfaceDeliveries({ db: f.db, pubsub: f.pubsub, artifacts: f.artifactDeps }, 10);
  expect(listed?.text).toStartWith("Coloco na sua agenda? Design review, ");
  expect(listed?.choices).toEqual(["Pode colocar", "Agora não"]);

  expect(await send("2")).toMatchObject({ status: "posted", messageId: null });
  const [decided] = await f.db.select().from(calendarProposals).where(eq(calendarProposals.id, p.id));
  expect(decided?.status).toBe("dismissed");
});

test("a surface turn may ask one pick of a few options, never several at once", () => {
  const tool = (name: string) => ({ name, scope: "chat", sensitive: false });
  expect(surfaceRefusalClass(tool("ask_choices"), { questions: [{ question: "A?" }] })).toBeNull();
  expect(surfaceRefusalClass(tool("ask_choices"), { questions: [{}, {}] })).toBe("several_picks");
  expect(surfaceRefusalClass(tool("start_poll"), { multiple: true })).toBe("several_picks");
  expect(surfaceRefusalClass(tool("show_block"), {})).toBe("card");
});

test("a question with a single choice, or none, keeps its card's link into the app", async () => {
  const { id } = await link();
  const { run } = await turn(id);
  const q = await question(run, ["Only"]);
  const asking = await reply(run, "Ok?", { questionId: q.id });
  const [listed] = await listSurfaceDeliveries({ db: f.db, pubsub: f.pubsub, artifacts: f.artifactDeps }, 10);
  expect(listed?.card?.kind).toBe("question");
  expect(listed?.card?.url).toContain(`m=${asking.id}`);
  expect(listed?.choices).toEqual(["Only"]);
  if (!listed) throw new Error("not listed");
  expect(whatsappTextOf(listed)).not.toContain("Responda com o número");
});

// ── Approvals decided with a number (ADR 0226 addendum of 2026-12-10) ─────────────────────────────────────────────

async function approval(
  run: { id: string; channelId: string; threadRootId: string },
  tool: string,
  scope: string,
  params: Record<string, unknown>,
) {
  const [row] = await f.db
    .insert(schema.approvals)
    .values({
      orgId: f.org.id,
      runId: run.id,
      agentId: (await kepler()).id,
      channelId: run.channelId,
      threadRootId: run.threadRootId,
      toolUseId: crypto.randomUUID(),
      tool,
      scope,
      params,
      actionHash: crypto.randomUUID(),
      title: tool,
      ownerUserId: f.owner.id,
      expiresAt: new Date(Date.now() + 3_600_000),
    })
    .returning();
  if (!row) throw new Error("no approval");
  return row;
}

const listedOne = async () => {
  const [listed] = await listSurfaceDeliveries({ db: f.db, pubsub: f.pubsub, artifacts: f.artifactDeps }, 10);
  if (!listed) throw new Error("not listed");
  return listed;
};

test("deleting branches on GitHub goes out written in full, and 1 approves it as the person, from the surface", async () => {
  const { id } = await link();
  const { run } = await turn(id);
  const asked = await approval(run, "delete_branches", "github:git.write", {
    repo: "acme/app",
    branches: ["old-1", "old-2"],
  });
  await reply(run, "Approval request: delete_branches", { approvalId: asked.id });
  const listed = await listedOne();
  expect(listed.text).toBe("Apago estas branches?\n\nRepositório: acme/app\nBranch: old-1\nBranch: old-2");
  expect(listed.choices).toEqual(["Aprovar", "Recusar"]);
  expect(listed.card).toBeNull();

  expect(await send("1")).toMatchObject({ status: "posted", messageId: null });
  const [decided] = await f.db.select().from(schema.approvals).where(eq(schema.approvals.id, asked.id));
  expect(decided).toMatchObject({ status: "approved", decidedByUserId: f.owner.id });
  const [audit] = await f.db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.orgId, f.org.id), eq(schema.auditLog.action, "approval.approved")));
  expect(audit?.details).toMatchObject({ surface: "example chat" });
});

test("2 refuses a merge; one whose text could hide something, or one of two waiting, keeps its page", async () => {
  const { id } = await link();
  const { run } = await turn(id);
  const merge = (title: string) =>
    approval(run, "github_merge_pull_request", "github:pr.merge", {
      owner: "acme",
      repo: "app",
      pullNumber: 42,
      merge_method: "squash",
      commit_title: title,
      commit_message: "",
    });
  const plain = await merge("Ship the new login");
  await reply(run, "Approval request", { approvalId: plain.id });
  const listed = await listedOne();
  expect(listed.text).toBe(
    "Faço o merge deste pull request?\n\nRepositório: acme/app\nPull request: #42\nMétodo: squash\nTítulo do commit: Ship the new login\nMensagem do commit:\n(vazio)",
  );
  expect(await send("2")).toMatchObject({ status: "posted" });
  const [refused] = await f.db.select().from(schema.approvals).where(eq(schema.approvals.id, plain.id));
  expect(refused?.status).toBe("refused");

  await f.db.delete(surfaceDeliveries);
  const hidden = await merge(`Ship it${String.fromCodePoint(0x202e)}nigol`);
  await reply(run, "Approval request", { approvalId: hidden.id });
  const shown = await listedOne();
  expect(shown.choices).toBeNull();
  expect(shown.card?.kind).toBe("approval");

  await f.db.delete(surfaceDeliveries);
  await merge("Another one");
  await reply(run, "Approval request", { approvalId: hidden.id });
  expect((await listedOne()).choices).toBeNull();
});

test("only what reads as exactly itself is shown", () => {
  expect(shownAsIs("acme/app", "branch")).toBe(true);
  expect(shownAsIs("açme/app", "branch")).toBe(false);
  expect(shownAsIs("Plain title", "line")).toBe(true);
  expect(shownAsIs("Two\nlines", "line")).toBe(false);
  expect(shownAsIs("wide   gap", "line")).toBe(false);
  expect(shownAsIs(`no${String.fromCodePoint(0x200b)}space`, "line")).toBe(false);
  expect(shownAsIs(`nbsp${String.fromCodePoint(0xa0)}here`, "line")).toBe(false);
  expect(shownAsIs(`ﬁx ${String.fromCodePoint(0x5d0)}`, "line")).toBe(false);
  expect(shownAsIs("Olá, café", "line")).toBe(true);
  expect(shownAsIs("Hi,\n\nThanks.", "text")).toBe(true);
  expect(shownAsIs("Hi,\n\n\n\nThanks.", "text")).toBe(false);
});
