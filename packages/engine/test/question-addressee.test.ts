import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import type { ModelRequest } from "@cyryx-orbit/providers";
import {
  addChannelMember,
  answerQuestion,
  deleteAccount,
  dismissQuestion,
  drainOutbox,
  ForbiddenError,
  listThreads,
  postPersonMessage,
  removeChannelMember,
  removeMember,
  setMemberRoles,
  workViews,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

setDefaultTimeout(30_000);

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const WHY = "I need a person's answer before I go on: this decides what I change next.";

/** "@deimos ask: <json>": the agent calls `ask_user` with that input, then ends its turn. */
const reply = (req: ModelRequest) => {
  const last = JSON.stringify(req.messages.at(-1)?.content);
  if (last.includes("tool_result")) return { chunks: ["Ok."] };
  const input = /ask: (\{.*?\})(?:\\n|")/.exec(last.replaceAll('\\"', '"'))?.[1];
  return input
    ? { chunks: [], toolUses: [{ name: "ask_user", input: { why: WHY, ...JSON.parse(input) } }] }
    : { chunks: ["Feito."] };
};

const setupRoom = async () => {
  f = await setup({ askUser: true, reply });
  const bianca = await addMember(f.db, f.org.id, "member", "bianca");
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bianca.id });
  return { bianca };
};

const say = async (userId: string, body: string, threadId?: string) => {
  const message = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, userId, f.org.id, f.general.id, {
    body,
    threadId,
  });
  await drainOutbox(f.db, f.handlers);
  return message;
};

const ask = (input: Record<string, unknown>) => `@deimos ask: ${JSON.stringify(input)}`;

const questions = () => f.db.select().from(schema.agentQuestions);
const deps = () => ({ db: f.db, pubsub: f.pubsub });

describe("a question for one person", () => {
  test("it waits on them alone: only they answer it, skip it or hear about it", async () => {
    const { bianca } = await setupRoom();
    const root = await say(f.owner.id, "plano");
    await say(f.owner.id, ask({ question: "Qual foi o combinado?", person: "@bianca" }), root.id);

    const [q] = await questions();
    expect(q).toMatchObject({ requestedForUserId: bianca.id, status: "open" });
    const [card] = await f.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.id, q?.messageId ?? ""));
    expect(card?.meta.question).toMatchObject({ requestedForUserId: bianca.id });

    // The owner of the workspace is no exception.
    const id = q?.id ?? "";
    await expect(answerQuestion(deps(), f.owner.id, f.org.id, id, { text: "eu sei" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(dismissQuestion(deps(), f.owner.id, f.org.id, id)).rejects.toBeInstanceOf(ForbiddenError);

    const waiting = (await f.db.select().from(schema.notifications)).filter((n) => n.kind === "agent_question");
    expect(waiting.map((n) => n.userId)).toEqual([bianca.id]);
    const needsYou = async (userId: string) =>
      (await listThreads(f.db, userId, { orgId: f.org.id, needsYou: true })).threads.map((t) => t.id);
    expect(await needsYou(bianca.id)).toEqual([root.id]);
    expect(await needsYou(f.owner.id)).toEqual([]);

    // Replying in the thread doesn't answer it either, unless it is them.
    await say(f.owner.id, "acho que foi sexta", root.id);
    expect((await questions())[0]?.status).toBe("open");
    await say(bianca.id, "foi sexta", root.id);
    expect((await questions())[0]).toMatchObject({
      status: "answered",
      answer: "foi sexta",
      answeredByUserId: bianca.id,
    });
  });

  test("in a channel's main timeline, their plain reply answers it", async () => {
    const { bianca } = await setupRoom();
    await say(f.owner.id, ask({ question: "Qual foi o combinado?", person: "bianca" }));
    await say(bianca.id, "foi sexta");
    expect((await questions())[0]).toMatchObject({ status: "answered", answer: "foi sexta" });
  });

  test("they can skip it from the card", async () => {
    const { bianca } = await setupRoom();
    await say(f.owner.id, ask({ question: "Qual foi o combinado?", person: "bianca" }));
    const [q] = await questions();
    await dismissQuestion(deps(), bianca.id, f.org.id, q?.id ?? "");
    expect((await questions())[0]).toMatchObject({ status: "dismissed", answeredByUserId: bianca.id });
  });

  test("a person who can't read the conversation can't be asked there: the agent hears why", async () => {
    await setupRoom();
    const cosmo = await addMember(f.db, f.org.id, "member", "cosmo");
    await say(f.owner.id, ask({ question: "Qual foi o combinado?", person: cosmo.name }));
    await say(f.owner.id, ask({ question: "E agora?", person: "ninguem" }));
    expect(await questions()).toEqual([]);
    const results = (await f.db.select().from(schema.agentRunSteps))
      .filter((s) => s.kind === "tool_result")
      .map((s) => s.data as { content: string; isError: boolean });
    expect(results.map((r) => [r.isError, r.content])).toEqual([
      [true, expect.stringContaining("isn't in this conversation")],
      [true, expect.stringContaining('No one called "ninguem"')],
    ]);
  });

  test("an administrator reads the channel without being in it, so they can be asked; demoted, it goes back to the room", async () => {
    await setupRoom();
    const adm = await addMember(f.db, f.org.id, "admin", "carla");
    await say(f.owner.id, ask({ question: "Qual o orçamento?", person: adm.name }));
    const [q] = await questions();
    expect(q).toMatchObject({ requestedForUserId: adm.id, status: "open" });

    await setMemberRoles(f.db, f.owner.id, f.org.id, adm.id, [], { pubsub: f.pubsub });
    const [after] = await questions();
    expect(after).toMatchObject({ requestedForUserId: null, status: "open" });
    await answerQuestion(deps(), f.owner.id, f.org.id, after?.id ?? "", { text: "R$ 10 mil" });
    expect((await questions())[0]).toMatchObject({ status: "answered", answeredByUserId: f.owner.id });
  });

  test("someone else's message doesn't wait behind it: it gets a run of its own, the question stays theirs", async () => {
    const { bianca } = await setupRoom();
    const root = await say(f.owner.id, "plano");
    await say(f.owner.id, ask({ question: "Qual foi o combinado?", person: "bianca" }), root.id);
    const said = await say(f.owner.id, "@deimos enquanto isso, qual o status?", root.id);

    const runs = await f.db.select().from(schema.agentRuns);
    const waiting = runs.find((r) => r.status === "waiting_input");
    expect(waiting?.pendingMessageIds).toEqual([]);
    expect(runs.find((r) => r.triggerMessageId === said.id)?.status).toBe("done");
    expect((await questions())[0]).toMatchObject({ status: "open", requestedForUserId: bianca.id });

    // Theirs still goes to the waiting run.
    await say(bianca.id, "foi sexta", root.id);
    expect((await questions())[0]).toMatchObject({ status: "answered", answeredByUserId: bianca.id });
    expect((await f.db.select().from(schema.agentRuns)).every((r) => r.status === "done")).toBe(true);
  });

  const leaving: [string, (userId: string) => Promise<unknown>][] = [
    [
      "leaves the channel",
      (id) => removeChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: id }, { pubsub: f.pubsub }),
    ],
    ["leaves the workspace", (id) => removeMember(f.db, f.owner.id, f.org.id, id, { pubsub: f.pubsub })],
    ["deletes their account", (id) => deleteAccount(f.db, id, { pubsub: f.pubsub })],
  ];
  for (const [how, leave] of leaving) {
    test(`the person it is for ${how}: it goes back to the room, whose reply answers it`, async () => {
      const { bianca } = await setupRoom();
      const root = await say(f.owner.id, "plano");
      await say(f.owner.id, ask({ question: "Qual foi o combinado?", person: "bianca" }), root.id);
      await leave(bianca.id);

      const [q] = await questions();
      expect(q).toMatchObject({ status: "open", requestedForUserId: null });
      const [card] = await f.db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.id, q?.messageId ?? ""));
      expect(card?.meta.question).toMatchObject({ requestedForUserId: null });
      const open = (await f.db.select().from(schema.notifications)).filter(
        (n) => n.kind === "agent_question" && !n.doneAt,
      );
      expect(open.map((n) => n.userId)).toEqual([f.owner.id]);
      await answerQuestion(deps(), f.owner.id, f.org.id, q?.id ?? "", { text: "sexta" });
      expect((await questions())[0]).toMatchObject({ status: "answered", answeredByUserId: f.owner.id });
    });
  }

  test("a long work's view carries who it waits for", async () => {
    const { bianca } = await setupRoom();
    await say(f.owner.id, ask({ question: "Qual foi o combinado?", person: "bianca" }));
    const [run] = await f.db.select().from(schema.agentRuns);
    const [work] = await f.db
      .insert(schema.agentWorks)
      .values({
        orgId: f.org.id,
        agentId: f.agent.id,
        channelId: f.general.id,
        anchorMessageId: run?.triggerMessageId ?? "",
        title: "Combinado",
        ownThread: false,
        how: "agent",
        lastUpdateAt: new Date(),
        status: "live",
      })
      .returning();
    await f.db.update(schema.agentRuns).set({ workId: work?.id });
    const view = (await workViews(f.db, f.org.id, [work?.id ?? ""])).get(work?.id ?? "");
    expect(view?.question).toMatchObject({ requestedForUserId: bianca.id });
  });
});

describe("a question that doesn't say who it is for", () => {
  test("it names the person behind the run and nobody else here: it is theirs", async () => {
    const { bianca } = await setupRoom();
    await say(bianca.id, ask({ question: "Qual foi o combinado, Bianca?" }));
    expect((await questions())[0]?.requestedForUserId).toBe(bianca.id);
  });

  test("it names someone else: their name alone proves nothing, it stays with the room", async () => {
    const { bianca } = await setupRoom();
    await say(f.owner.id, ask({ question: "Bianca, qual foi o combinado?" }));
    const [q] = await questions();
    expect(q?.requestedForUserId).toBeNull();
    await answerQuestion(deps(), bianca.id, f.org.id, q?.id ?? "", { text: "sexta" });
  });

  test("it names two people, or nobody: anyone here answers, as ever", async () => {
    const { bianca } = await setupRoom();
    await say(bianca.id, ask({ question: "Bianca e ana, qual foi o combinado?" }));
    await say(f.owner.id, ask({ question: "Qual ambiente?" }));
    expect((await questions()).map((q) => q.requestedForUserId)).toEqual([null, null]);
  });

  test("it names who just wrote here: they are who it replies to, even with someone else behind the run", async () => {
    let turn = 0;
    f = await setup({
      askUser: true,
      reply: (req: ModelRequest) => {
        if (!JSON.stringify(req.messages).includes("primeira")) return { chunks: ["Feito."] };
        turn++;
        if (turn > 2) return { chunks: ["Ok."] };
        const question = turn === 1 ? "A primeira, qual foi?" : "Bianca, e a segunda?";
        return { chunks: [], toolUses: [{ name: "ask_user", input: { why: WHY, question } }] };
      },
    });
    const bianca = await addMember(f.db, f.org.id, "member", "bianca");
    await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bianca.id });
    const root = await say(f.owner.id, "plano");
    await say(f.owner.id, "@deimos me ajuda com a primeira", root.id);
    await say(bianca.id, "foi sexta", root.id);
    expect((await questions()).map((q) => q.requestedForUserId).sort()).toEqual([bianca.id, null].sort());
  });

  test("the name has to be a whole word", async () => {
    const { bianca } = await setupRoom();
    await say(bianca.id, ask({ question: "Quem cuida da biallelic?" }));
    expect((await questions())[0]?.requestedForUserId).toBeNull();
  });
});
