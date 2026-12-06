import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import { systemText } from "@cyryx-orbit/providers";
import {
  AGENT_CHIME_IN_SCORE,
  addChannelMember,
  createAgent,
  createAgentRuns,
  createChannel,
  createGyroJudge,
  createGyroKey,
  createGyroRouterStrategy,
  createJobHandlers,
  createLlmJudge,
  DEFAULT_PICKS_PER_HOUR,
  DEFAULT_ROUTER_POLICY,
  drainOutbox,
  GyroOffError,
  gyroCostNanoUsd,
  gyroCostOf,
  insertMessage,
  loadReplyPolicy,
  messageRouter,
  postPersonMessage,
  RouterChainEnd,
  RouterSkip,
  type RouterStrategy,
  type RoutingCandidate,
  type RoutingInput,
  routeChain,
  routeMessage,
  SPOKEN_TO,
  selectAgents,
  standingJudge,
  withJudgeFallback,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(() => f?.close());

const cand = (agentId: string): RoutingCandidate => ({ agentId, handle: agentId, name: agentId, role: "", about: "" });
const policy = { minScore: 0.5, maxAgents: 2, maxHops: 3, continuityMinScore: 0.3, singleAgentMinScore: 0.35 };

describe("policy in code", () => {
  test("continuity lowers the bar for the agent the person was just talking to, even past a low need score", () => {
    const result = {
      agents: [
        { agentId: "a", score: 0.32 },
        { agentId: "b", score: 0.45 },
      ],
      needsAgent: 0.3,
    };
    expect(selectAgents([cand("a"), cand("b")], result, policy)).toEqual([]);
    expect(selectAgents([cand("a"), cand("b")], result, policy, { continuityAgentId: "a" })).toEqual(["a"]);
    expect(
      selectAgents([cand("a"), cand("b")], { ...result, agents: [{ agentId: "a", score: 0.2 }] }, policy, {
        continuityAgentId: "a",
      }),
    ).toEqual([]);
  });

  test("the only agent of a room answers a greeting at a lower bar; with two agents it doesn't", () => {
    expect(selectAgents([cand("a")], { agents: [{ agentId: "a", score: 0.4 }], needsAgent: 0.4 }, policy)).toEqual([
      "a",
    ]);
    expect(
      selectAgents([cand("a"), cand("b")], { agents: [{ agentId: "a", score: 0.4 }], needsAgent: 0.4 }, policy),
    ).toEqual([]);
  });
});

describe("routeChain", () => {
  const input = { orgId: "o", candidates: [cand("a")] } as unknown as RoutingInput;
  const step = (name: string, decide: RouterStrategy["decide"]): RouterStrategy => ({ name, decide });
  const decides = (name: string) => step(name, async () => ({ agents: [{ agentId: "a", score: 0.9 }] }));
  const fails = (name: string, message: string) => step(name, async () => Promise.reject(new Error(message)));
  const skips = (name: string, error: Error) => step(name, async () => Promise.reject(error));

  test("the first step that decides wins, under its own name, with the failures before it; a skip leaves no trace", async () => {
    const timings: unknown[][] = [];
    const chain = routeChain(
      [
        skips("gyro", new GyroOffError()),
        fails("llm", "no answer in 8 s"),
        skips("x", new RouterSkip()),
        decides("plan"),
      ],
      {
        onTiming: (name, ms, attrs) => {
          if (name === "router_step_ms" && ms >= 0) timings.push([attrs.step, attrs.outcome]);
        },
      },
    );
    expect(await chain.decide(input)).toEqual({
      agents: [{ agentId: "a", score: 0.9 }],
      strategy: "plan",
      failures: ["llm: no answer in 8 s"],
    });
    expect(timings).toEqual([
      ["gyro", "skipped"],
      ["llm", "failed"],
      ["x", "skipped"],
      ["plan", "decided"],
    ]);
    // The first step decides: no failures at all.
    expect(await routeChain([decides("gyro"), fails("llm", "never asked")]).decide(input)).toEqual({
      agents: [{ agentId: "a", score: 0.9 }],
      strategy: "gyro",
    });
  });

  test("no step decides: what failed goes to the rules", async () => {
    const error = await routeChain([fails("gyro", "TypeSafe answered 529"), skips("llm", new RouterSkip())])
      .decide(input)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RouterChainEnd);
    expect((error as RouterChainEnd).failures).toEqual(["gyro: TypeSafe answered 529"]);
  });
});

/**
 * A fake TypeSafe endpoint: records requests, answers with scripted nouls per handle, `choice`, the tie-break
 * Choice's probabilities by handle (default 0.9 for `best`), and `to`, the addressee Choice's (none: "none").
 */
function fakeGyro(
  script: (state: Record<string, unknown>) =>
    | {
        nouls: Record<string, number>;
        needs: number;
        best?: string;
        choice?: Record<string, number>;
        everyone?: number;
        to?: Record<string, number>;
        /** The `social` Choice's pick and confidence. */
        social?: { choice: string; confidence: number };
      }
    | Error,
) {
  const requests: { headers: Headers; body: Record<string, unknown> }[] = [];
  const fetcher = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as {
      state: Record<string, unknown>;
      questions: Record<string, { instructions: { agent?: { handle: string } } }>;
    };
    requests.push({ headers: new Headers(init.headers), body });
    const r = script(body.state);
    if (r instanceof Error) return new Response("boom", { status: 529 });
    const answers: Record<string, unknown> = { needs_agent: { type: "noul", noul: r.needs } };
    for (const [key, q] of Object.entries(body.questions)) {
      if (key.startsWith("agent_"))
        answers[key] = { type: "noul", noul: r.nouls[q.instructions.agent?.handle ?? ""] ?? 0 };
    }
    if (body.questions.for_everyone) answers.for_everyone = { type: "noul", noul: r.everyone ?? 0 };
    if (body.questions.best_agent) {
      answers.best_agent = {
        type: "choice",
        choice: r.best ?? "none",
        probabilities: r.choice ?? { [r.best ?? "none"]: 0.9 },
        confidence: r.choice?.[r.best ?? "none"] ?? 0.8,
      };
    }
    if (body.questions.addressee) {
      const to = r.to ?? { none: 1 };
      const [choice] = Object.entries(to).sort((a, b) => b[1] - a[1])[0] ?? ["none"];
      answers.addressee = { type: "choice", choice, probabilities: to, confidence: 0.8 };
    }
    if (body.questions.social && r.social)
      answers.social = { type: "choice", ...r.social, probabilities: { [r.social.choice]: r.social.confidence } };
    return Response.json({ model: "jev-1.14.0", answers, usage: { input_tokens: 1200, output_tokens: 30 } });
  }) as unknown as typeof fetch;
  return { fetcher, requests };
}

const post = (fx: Fixture, body: string, threadId?: string) =>
  postPersonMessage({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, fx.general.id, { body, threadId });

describe("Gyro's questions", () => {
  const socialOf = async (social: { choice: string; confidence: number } | undefined, needs = 0.05) => {
    const gyro = fakeGyro(() => ({ nouls: {}, needs, ...(social ? { social } : {}) }));
    const decided = await createGyroRouterStrategy({
      key: "k",
      recordUsage: async () => {},
      fetch: gyro.fetcher,
    }).decide({
      orgId: "o",
      channel: { id: "c", name: "geral", topic: "" },
      message: { id: "m", author: "ana", body: "boa noite pessoal" },
      thread: [],
      candidates: [cand("deimos"), cand("qa")],
      authorUserId: "u",
    });
    return { decided, gyro };
  };

  test("a clear pick from the set reacts; an unsure one, none or a choice outside the set doesn't", async () => {
    expect((await socialOf({ choice: "🌙", confidence: 0.9 })).decided.social).toEqual({ react: true, emoji: "🌙" });
    expect((await socialOf({ choice: "🌙", confidence: 0.3 })).decided.social).toEqual({ react: false, emoji: "🌙" });
    expect((await socialOf({ choice: "none", confidence: 0.9 })).decided.social).toEqual({ react: false, emoji: "" });
    expect((await socialOf({ choice: "🖕", confidence: 0.9 })).decided.social).toEqual({ react: false, emoji: "" });
    expect((await socialOf(undefined)).decided.social).toBeUndefined();
  });

  test("insisting that nobody answered is a yes to 'should any agent reply?'", async () => {
    const { gyro } = await socialOf(undefined);
    const questions = gyro.requests[0]?.body.questions as { needs_agent: { instructions: string } };
    expect(questions.needs_agent.instructions).toContain(
      'Also yes when the person insists or complains that nobody answered ("alô???", "ninguém vai responder?", a greeting again after nobody answered the first)',
    );
  });

  test("name a message to the room in both languages, for every agent and for each one", async () => {
    const gyro = fakeGyro(() => ({ nouls: {}, needs: 0.9 }));
    await createGyroRouterStrategy({ key: "k", recordUsage: async () => {}, fetch: gyro.fetcher }).decide({
      orgId: "o",
      channel: { id: "c", name: "geral", topic: "" },
      message: { id: "m", author: "ana", body: "e agora, vocês dois?" },
      thread: [],
      candidates: [cand("deimos"), cand("qa")],
    });
    const questions = gyro.requests[0]?.body.questions as {
      for_everyone: { instructions: string };
      agent_0: { instructions: { question: string } };
    };
    for (const phrase of ["everyone", "all of you", "gente", "vocês", "agentes"]) {
      expect(questions.for_everyone.instructions).toContain(`"${phrase}"`);
      expect(questions.agent_0.instructions.question).toContain(`"${phrase}"`);
    }
  });

  test("read who each message names and a person's messages in a row as one, and say who those are for", async () => {
    const gyro = fakeGyro(() => ({ nouls: {}, needs: 0.1 }));
    await createGyroRouterStrategy({ key: "k", recordUsage: async () => {}, fetch: gyro.fetcher }).decide({
      orgId: "o",
      channel: { id: "c", name: "geral", topic: "" },
      message: { id: "m", author: "ana", body: "boa tarde walter\ncomo esta hoje", names: ["Walter"] },
      thread: [{ author: "@alya", body: "Campanha publicada." }],
      candidates: [cand("alya")],
      aloneWith: "alya",
    });
    const body = gyro.requests[0]?.body as {
      state: Record<string, unknown>;
      questions: { needs_agent: { instructions: string }; agent_0: { instructions: { question: string } } };
    };
    expect(body.state).toMatchObject({
      latest_message: { from: "ana", names: ["Walter"], text: "boa tarde walter\ncomo esta hoje" },
      recent_messages: [{ from: "@alya", names: [], text: "Campanha publicada." }],
      alone_with: "@alya",
    });
    for (const text of [body.questions.needs_agent.instructions, body.questions.agent_0.instructions.question]) {
      expect(text).toContain("Messages a person sends in a row continue the same address");
      expect(text).toContain("A message to a person, by @ or by name, is for that person, not for an agent.");
      expect(text).toContain("Greetings and small talk between people get no agent.");
    }
  });
});

describe("who a message speaks to", () => {
  const alya = { ...cand("alya"), name: "Alya", role: "Engenharia" };
  const tycho = { ...cand("tycho"), name: "Tycho" };
  const decide = (answer: Parameters<typeof fakeGyro>[0], body: string, more: Partial<RoutingInput> = {}) => {
    const gyro = fakeGyro(answer);
    const strategy = createGyroRouterStrategy({ key: "k", recordUsage: async () => {}, fetch: gyro.fetcher });
    const decided = strategy.decide({
      orgId: "o",
      channel: { id: "c", name: "geral", topic: "" },
      message: { id: "m", author: "ana", body },
      thread: [],
      candidates: [alya, tycho],
      ...more,
    });
    return { gyro, decided };
  };
  const scores = (r: { agents: { agentId: string; score: number }[] }) =>
    Object.fromEntries(r.agents.map((a) => [a.agentId, Math.round(a.score * 100) / 100]));

  test("Gyro is asked which agent it speaks to, and an agent it only names as someone to ask is a no", async () => {
    const { gyro, decided } = decide(() => ({ nouls: {}, needs: 0.8 }), "alya pergunta pro tycho ai qual meu email");
    await decided;
    const questions = gyro.requests[0]?.body.questions as {
      needs_agent: { instructions: string };
      agent_1: { instructions: { question: string } };
      best_agent: { instructions: string };
      addressee: { type: string; instructions: string; criteria: Record<string, string> };
    };
    expect(questions.addressee.type).toBe("choice");
    expect(questions.addressee.criteria).toEqual({
      alya: "Alya (@alya), Engenharia",
      tycho: "Tycho (@tycho)",
      none: "No agent in particular.",
    });
    for (const text of [
      questions.needs_agent.instructions,
      questions.agent_1.instructions.question,
      questions.best_agent.instructions,
      questions.addressee.instructions,
    ])
      expect(text).toContain(SPOKEN_TO);
    expect(questions.agent_1.instructions.question).toContain(
      "No when it speaks to another agent, even when it names this one as someone to ask, involve or hand over to",
    );
    // Right after Tycho spoke, "pergunta pra Alya se o PR subiu" speaks to Tycho.
    expect(SPOKEN_TO).toContain(
      "A follow-up that names another agent only as someone to ask, involve or hand over to still speaks to the agent the person was just talking to",
    );
    expect(questions.addressee.instructions).toContain(
      "The agent the person was just talking to is `agent_just_talking`.",
    );
  });

  test("'alya pergunta pro tycho ai qual meu email mais recente pls' is Alya's, not Tycho's who has the email", async () => {
    // Gyro's answers on 2026-10-31: Tycho 0.90, Alya 0.52, needs 0.78, best @tycho, and an addressee Choice that
    // hears Alya (assumed: the real Gyro hasn't answered it yet).
    const { decided } = decide(
      () => ({
        nouls: { "@tycho": 0.9, "@alya": 0.52 },
        needs: 0.78,
        best: "tycho",
        to: { alya: 0.86, tycho: 0.08, none: 0.06 },
      }),
      "alya pergunta pro tycho ai qual meu email mais recente pls",
    );
    const result = await decided;
    expect(result.addressee).toBe("alya");
    // Alya as far as an agent is needed (0.78 × 0.86); Tycho only as far as it might speak to him or to nobody.
    expect(scores(result)).toEqual({ alya: 0.67, tycho: 0.14 });
    expect(selectAgents([alya, tycho], result, policy)).toEqual(["alya"]);
    expect(result.reason).toBe("to @alya (0.86); best @tycho (confidence 0.80)");
  });

  test("what worked still does: to Tycho by name, to anyone, to everyone, to a person", async () => {
    const to = async (answer: Parameters<typeof fakeGyro>[0]) => {
      const result = await decide(answer, "x").decided;
      return { picked: selectAgents([alya, tycho], result, policy), addressee: result.addressee };
    };
    // "tycho, qual meu email mais recente?"
    expect(
      await to(() => ({
        nouls: { "@tycho": 0.92, "@alya": 0.1 },
        needs: 0.9,
        best: "tycho",
        to: { tycho: 0.9, none: 0.1 },
      })),
    ).toEqual({ picked: ["tycho"], addressee: "tycho" });
    // "alguém sabe qual meu email mais recente?": whoever can.
    expect(
      await to(() => ({
        nouls: { "@tycho": 0.85, "@alya": 0.2 },
        needs: 0.85,
        best: "tycho",
        to: { none: 0.9, tycho: 0.06, alya: 0.04 },
      })),
    ).toEqual({ picked: ["tycho"], addressee: undefined });
    // "orbit, cada um diz seu nome": every agent, whoever the Choice leaned to.
    expect(
      await to(() => ({
        nouls: { "@tycho": 0.9, "@alya": 0.9 },
        needs: 0.9,
        everyone: 0.9,
        to: { alya: 0.7, tycho: 0.2, none: 0.1 },
      })),
    ).toEqual({ picked: ["alya", "tycho"], addressee: undefined });
    // "walter, a alya já terminou o relatório?": a person's.
    expect(
      await to(() => ({ nouls: { "@alya": 0.2, "@tycho": 0.05 }, needs: 0.1, to: { none: 0.8, alya: 0.2 } })),
    ).toEqual({ picked: [], addressee: undefined });
  });

  test("unsure which agent it speaks to (under 0.6), the scores stand", async () => {
    // That day's answers with a Choice that only leans to Alya: Tycho, as before. Capped and not lifted, nobody was.
    const day = { nouls: { "@tycho": 0.9, "@alya": 0.52 }, needs: 0.78, best: "tycho" };
    const before = await decide(() => day, "x").decided;
    const leaning = await decide(() => ({ ...day, to: { alya: 0.55, tycho: 0.35, none: 0.1 } }), "x").decided;
    expect(leaning.addressee).toBeUndefined();
    expect(leaning.agents).toEqual(before.agents);
    expect(selectAgents([alya, tycho], leaning, policy)).toEqual(["tycho"]);
    // "alguém sabe qual meu email mais recente?" leaning a little to Alya, who can't help: still Tycho, who can.
    const anyone = await decide(
      () => ({ nouls: { "@tycho": 0.85, "@alya": 0.2 }, needs: 0.85, best: "tycho", to: { alya: 0.53, none: 0.47 } }),
      "x",
    ).decided;
    expect(selectAgents([alya, tycho], anyone, policy)).toEqual(["tycho"]);
  });

  test("an agent's message isn't asked who it speaks to: another agent chimes in only past its own bar", async () => {
    // "@alya: Tycho, confere a agenda?" with Tycho at 0.6: the floor from who it speaks to would lift him past 0.75.
    const { gyro, decided } = decide(
      () => ({ nouls: { "@tycho": 0.6, "@alya": 0.1 }, needs: 0.85, to: { tycho: 0.92, none: 0.08 } }),
      "Tycho, confere a agenda?",
      { message: { id: "m", author: "@deimos", body: "Tycho, confere a agenda?" }, authorUserId: null },
    );
    const result = await decided;
    expect(gyro.requests[0]?.body.questions).not.toHaveProperty("addressee");
    expect(result.addressee).toBeUndefined();
    expect(scores(result).tycho).toBeLessThan(AGENT_CHIME_IN_SCORE);
  });

  /** #general with Alya and Tycho besides Deimos, and Gyro answering as on 2026-10-31 with the addressee Choice. */
  async function team(reply?: NonNullable<Parameters<typeof setup>[0]>["reply"]) {
    f = await setup({ askAgent: true, reply });
    const make = async (name: string, handle: string, role: string) => {
      const a = await createAgent(
        f.db,
        f.owner.id,
        f.org.id,
        { name, handle, role, credentialId: f.credential.id },
        { model: "claude-sonnet-5-5" },
      );
      await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: f.general.id, agentId: a.id });
      return a;
    };
    const agents = {
      alya: await make("Alya", "alya", "Engenharia"),
      tycho: await make("Tycho", "tycho", "Assistente"),
    };
    const gyro = fakeGyro((state) =>
      String((state.latest_message as { from: string }).from).startsWith("@")
        ? { nouls: {} as Record<string, number>, needs: 0 }
        : {
            nouls: { "@tycho": 0.9, "@alya": 0.52 },
            needs: 0.78,
            best: "tycho",
            to: { alya: 0.86, tycho: 0.08, none: 0.06 },
          },
    );
    const strategy = createGyroRouterStrategy({ key: "k", recordUsage: async () => {}, fetch: gyro.fetcher });
    return { ...agents, gyro, strategy };
  }
  const decisionOf = async (messageId: string) =>
    (await f.db.select().from(schema.routingDecisions).where(eq(schema.routingDecisions.messageId, messageId)))[0];

  test("the agent spoken to answers, may not pass, and asks the other one itself", async () => {
    const asked = /your question to @tycho\]: ([^"\\]+)/;
    const t = await team((req) => {
      const last = JSON.stringify(req.messages.at(-1)?.content);
      if (systemText(req.system).includes("A private conversation between agents"))
        return { chunks: ["O mais recente: Lumen, Proposta revisada."] };
      const heard = asked.exec(last);
      if (heard) return { chunks: [`O Tycho disse: ${heard[1]}`] };
      if (last.includes("tool_result")) return { chunks: ["Perguntei ao Tycho, já te conto."] };
      return {
        chunks: [],
        toolUses: [{ name: "ask_agent", input: { agent: "@tycho", question: "Qual o email mais recente da Ana?" } }],
      };
    });
    const handlers = createJobHandlers({
      ...f.jobDeps,
      router: { enabled: true, model: "claude-haiku-5-5", gyro: { key: "k", fetch: t.gyro.fetcher } },
    });
    const m = await post(f, "alya pergunta pro tycho ai qual meu email mais recente pls");
    await drainOutbox(f.db, handlers);

    const decision = await decisionOf(m.id);
    expect(decision?.selectedAgentIds).toEqual([t.alya.id]);
    // Addressed: the follow-up marker, so the reply policy gives Alya no `pass`.
    expect(decision?.reason).toStartWith("follow-up; gyro: to @alya (0.86)");
    const runs = await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.triggerMessageId, m.id));
    expect(runs.map((r) => r.agentId)).toEqual([t.alya.id]);
    expect((await loadReplyPolicy(f.db, f.org.id, runs[0]?.id ?? ""))?.mayPass).toBe(false);
    // Tycho got no run of his own for Ana's message, so Alya's question to him goes through.
    const [consultation] = await f.db.select().from(schema.agentConsultations);
    expect(consultation).toMatchObject({
      askerAgentId: t.alya.id,
      targetAgentId: t.tycho.id,
      status: "answered",
      answer: "O mais recente: Lumen, Proposta revisada.",
    });
  });

  test("right after Tycho spoke, a short message or a reply to him that speaks to Alya still goes to Alya", async () => {
    const t = await team();
    const say = (body: string, secondsAgo: number, meta?: Record<string, unknown>) =>
      insertMessage(f.db, {
        orgId: f.org.id,
        channelId: f.general.id,
        author: { type: "person", userId: f.owner.id },
        body,
        meta,
        createdAt: new Date(Date.now() - secondsAgo * 1000),
      });
    await say("tycho, bom dia", 120);
    const hello = await insertMessage(f.db, {
      orgId: f.org.id,
      channelId: f.general.id,
      author: { type: "agent", agentId: t.tycho.id, runId: null, hop: 1, stretchId: null },
      body: "Bom dia, Ana! Em que posso ajudar?",
      createdAt: new Date(Date.now() - 60_000),
    });
    const route = async (messageId: string) =>
      routeMessage(
        { db: f.db, strategy: t.strategy, policy: { ...DEFAULT_ROUTER_POLICY, maxHops: 3 } },
        { orgId: f.org.id, messageId },
      );
    // Short enough to be a follow-up of the talk with Tycho.
    const short = await say("alya, pergunta pro tycho meu email", 30);
    expect(await route(short.id)).toMatchObject({ selected: [t.alya.id], continuityAgentId: t.alya.id });
    // A quote reply to Tycho's message.
    const reply = await say("alya, confere com o tycho meu email mais recente", 0, {
      replyTo: {
        messageId: hello.id,
        author: { type: "agent", id: t.tycho.id },
        authorName: "Tycho",
        excerpt: "Bom dia",
      },
    });
    expect((await route(reply.id)).selected).toEqual([t.alya.id]);
    expect((await decisionOf(reply.id))?.reason).toStartWith("follow-up");
  });

  test("a reply to Tycho that only hands over to Alya stays Tycho's: Alya takes a reply only past her own bar", async () => {
    const t = await team();
    // The Choice hears Alya in "isso do deploy é com a alya", but no agent should answer it as for itself.
    const gyro = fakeGyro(() => ({
      nouls: { "@alya": 0.1, "@tycho": 0.2 },
      needs: 0.15,
      to: { alya: 0.65, none: 0.35 },
    }));
    const strategy = createGyroRouterStrategy({ key: "k", recordUsage: async () => {}, fetch: gyro.fetcher });
    const report = await insertMessage(f.db, {
      orgId: f.org.id,
      channelId: f.general.id,
      author: { type: "agent", agentId: t.tycho.id, runId: null, hop: 1, stretchId: null },
      body: "Resumo de hoje: 3 emails novos do cliente, e o deploy de ontem falhou no CI.",
      createdAt: new Date(Date.now() - 60_000),
    });
    const handOver = async (where: { threadId?: string; meta?: Record<string, unknown> }) => {
      const m = await insertMessage(f.db, {
        orgId: f.org.id,
        channelId: f.general.id,
        author: { type: "person", userId: f.owner.id },
        body: "isso do deploy é com a alya",
        ...where,
      });
      const policy = { ...DEFAULT_ROUTER_POLICY, maxHops: 3 };
      return (await routeMessage({ db: f.db, strategy, policy }, { orgId: f.org.id, messageId: m.id })).selected;
    };
    const quoted = {
      messageId: report.id,
      author: { type: "agent", id: t.tycho.id },
      authorName: "Tycho",
      excerpt: "",
    };
    expect(await handOver({ meta: { replyTo: quoted } })).toEqual([t.tycho.id]);
    expect(await handOver({ threadId: report.id })).toEqual([t.tycho.id]);
  });
});

describe("the agent a person last talked to", () => {
  /**
   * `by`: an agent (in `runId`, when given), else Ana; `routedTo`: the agents the router sent it to, `working` when
   * their runs on it are still at work; `thread`: in the thread of that line of the talk.
   */
  type Said = [
    by: { id: string; runId?: string } | null,
    text: string,
    minutesAgo: number,
    routedTo?: { id: string }[],
    more?: { working?: boolean; thread?: number; strategy?: string },
  ];

  /** Ana alone with Tycho (PM) and Alya (Deimos), as in #private on 2026-10-31. */
  async function privateRoom() {
    f = await setup();
    const make = (name: string, role: string) =>
      createAgent(
        f.db,
        f.owner.id,
        f.org.id,
        { name, handle: name.toLowerCase(), role, credentialId: f.credential.id },
        { model: "claude-sonnet-5-5" },
      );
    const tycho = await make("Tycho", "PM");
    const alya = await make("Alya", "Deimos");
    let n = 0;
    /**
     * In a channel of their own: `before` (Ana's, or an agent's), then `body` by Ana (or `by`), routed on Gyro's
     * `answer` after the router's quiet wait (`quietMs`, none by default).
     */
    async function talk(
      before: Said[],
      body: string,
      answer: Parameters<typeof fakeGyro>[0],
      by: Said[0] = null,
      quietMs = 0,
    ) {
      n += 1;
      const now = Date.now();
      const channel = await createChannel(f.db, f.owner.id, f.org.id, { name: `private-${n}` });
      for (const a of [tycho, alya]) await addChannelMember(f.db, f.owner.id, f.org.id, channel.id, { agentId: a.id });
      const said: string[] = [];
      const say = async ([author, text, minutesAgo, routedTo, more]: Said) => {
        const m = await insertMessage(f.db, {
          orgId: f.org.id,
          channelId: channel.id,
          threadId: more?.thread === undefined ? null : said[more.thread],
          author: author
            ? { type: "agent", agentId: author.id, runId: author.runId ?? null, hop: 1, stretchId: null }
            : { type: "person", userId: f.owner.id },
          body: text,
          createdAt: new Date(now - minutesAgo * 60_000),
        });
        if (routedTo) {
          const selectedAgentIds = routedTo.map((a) => a.id);
          await f.db.insert(schema.routingDecisions).values({
            orgId: f.org.id,
            channelId: channel.id,
            messageId: m.id,
            strategy: more?.strategy ?? "gyro",
            candidates: [],
            selectedAgentIds,
          });
          if (more?.working) await f.db.transaction((tx) => createAgentRuns(tx, m, selectedAgentIds, "router"));
        }
        said.push(m.id);
        return m;
      };
      for (const line of before) await say(line);
      const m = await say([by, body, 0]);
      const strategy = createGyroRouterStrategy({
        key: "k",
        recordUsage: async () => {},
        fetch: fakeGyro(answer).fetcher,
      });
      const policy = { ...DEFAULT_ROUTER_POLICY, maxHops: 3 };
      const { selected } = await routeMessage(
        { db: f.db, strategy, policy, quietMs },
        { orgId: f.org.id, messageId: m.id },
      );
      const [decision] = await f.db
        .select()
        .from(schema.routingDecisions)
        .where(eq(schema.routingDecisions.messageId, m.id));
      return { selected, decision };
    }
    return { tycho, alya, talk };
  }

  /** Gyro on "me de bom dia todo dia ás 8:30 da manha" (2026-10-31): the same Noul for both, the Choice for `best`. */
  const bomDia = (best: string, other: string) => () => ({
    nouls: { "@tycho": 0.576, "@alya": 0.576 },
    needs: 0.54,
    best,
    choice: { [best]: 0.83, [other]: 0.12, none: 0.05 },
  });
  const BOM_DIA = "me de bom dia todo dia ás 8:30 da manha";

  test("'me de bom dia todo dia ás 8:30 da manha' 23 minutes after a talk with Alya is hers, though Tycho scored a little more", async () => {
    const t = await privateRoom();
    const talkWithAlya = (minutesAgo: number): Said[] => [
      [null, "alya quanto ta seu limite de uso?", minutesAgo + 0.4, [t.alya]],
      [t.alya, "Heitor, não consigo consultar meu saldo de uso por aqui.", minutesAgo],
    ];
    const { selected, decision } = await t.talk(talkWithAlya(22.8), BOM_DIA, bomDia("tycho", "alya"));
    // The scores stored that day: Tycho 0.626, Alya 0.555.
    const scores = Object.fromEntries(decision?.candidates.map((c) => [c.agentId, Math.round(c.score * 1000)]) ?? []);
    expect(scores).toEqual({ [t.tycho.id]: 626, [t.alya.id]: 555 });
    expect(selected).toEqual([t.alya.id]);
    // Kept with the agent she talks to, by code: Alya may not pass, and the reason says why.
    expect(decision?.reason).toBe("follow-up; last talked to; gyro: best @tycho (confidence 0.83)");
    // A thank-you the router sent to nobody since doesn't end the talk.
    const thanked = await t.talk([...talkWithAlya(22.8), [null, "valeu", 20, []]], BOM_DIA, bomDia("tycho", "alya"));
    expect(thanked.selected).toEqual([t.alya.id]);
    // Past what the router reads (30 minutes), the scores decide, as they did that day.
    expect((await t.talk(talkWithAlya(30.5), BOM_DIA, bomDia("tycho", "alya"))).selected).toEqual([t.tycho.id]);
    // Sooner, while she is still the agent just talking (5 minutes), the same, though it is no short follow-up.
    expect((await t.talk(talkWithAlya(5), BOM_DIA, bomDia("tycho", "alya"))).selected).toEqual([t.alya.id]);
    // Right after Tycho spoke on his own, he is the one just talking: the scores decide, as before.
    const afterTycho = await t.talk(
      [...talkWithAlya(5), [t.tycho, "Lembrete: a daily começa em 10 minutos.", 1]],
      BOM_DIA,
      bomDia("tycho", "alya"),
    );
    expect(afterTycho.selected).toEqual([t.tycho.id]);
  });

  test("a message that clearly fits the other agent still goes to it", async () => {
    const t = await privateRoom();
    const talkWithAlya: Said[] = [
      [null, "alya quanto ta seu limite de uso?", 23],
      [t.alya, "Não consigo ver meu saldo por aqui.", 22],
    ];
    // Alya could do it too, but Tycho is a clear pick, 0.3 over her (0.96 to 0.52).
    const roadmap = await t.talk(talkWithAlya, "resume a discussão de ontem no #produto e atualiza o roadmap", () => ({
      nouls: { "@tycho": 0.9, "@alya": 0.55 },
      needs: 0.85,
      best: "tycho",
    }));
    expect(roadmap.selected).toEqual([t.tycho.id]);
    expect(roadmap.decision?.reason).not.toContain("follow-up");
    // Alya could do it nearly as well (0.72 to 0.96, under 0.3 apart), but the tie-break is sure it fits Tycho, the PM.
    const sprint = await t.talk(talkWithAlya, "cria uma task pro sprint de amanhã com os itens do roadmap", () => ({
      nouls: { "@tycho": 0.9, "@alya": 0.75 },
      needs: 0.9,
      best: "tycho",
      choice: { tycho: 0.95, alya: 0.03, none: 0.02 },
    }));
    expect(sprint.selected).toEqual([t.tycho.id]);
    expect(sprint.decision?.reason).toBe("gyro: best @tycho (confidence 0.95)");
    // Alya can't do it: under her bar.
    const tasks = await t.talk(talkWithAlya, "e o roadmap, como está?", () => ({
      nouls: { "@tycho": 0.7, "@alya": 0.2 },
      needs: 0.8,
      best: "tycho",
    }));
    expect(tasks.selected).toEqual([t.tycho.id]);
  });

  test("a message the team's coordinator took (before ADR 0137) isn't a talk with it", async () => {
    const t = await privateRoom();
    // Tycho took Ana's question as the coordinator and handed it to Alya, who did the work.
    const handedOver = await t.talk(
      [
        [null, "alguém consegue ver se o PR do checkout subiu?", 15, [t.tycho], { strategy: "rule:coordinator" }],
        [t.tycho, "@alya pode olhar o PR do checkout?", 14.6],
        [t.alya, "Subiu sim, está verde.", 14],
      ],
      "e os testes de integração passaram?",
      () => ({ nouls: { "@tycho": 0.55, "@alya": 0.72 }, needs: 0.8, best: "alya" }),
    );
    expect(handedOver.selected).toEqual([t.alya.id]);
    expect(handedOver.decision?.reason).toBe("gyro: best @alya (confidence 0.80)");
    // A greeting the coordinator answered doesn't keep the next request with it.
    const greeted = await t.talk(
      [
        [null, "bom dia", 12.4, [t.tycho], { strategy: "rule:coordinator" }],
        [t.tycho, "Bom dia, Ana!", 12],
      ],
      "o checkout está dando 500",
      () => ({ nouls: { "@tycho": 0.5, "@alya": 0.75 }, needs: 0.9, best: "alya" }),
    );
    expect(greeted.selected).toEqual([t.alya.id]);
  });

  test("a message nobody picked goes to the agent last talked to", async () => {
    const t = await privateRoom();
    // Nobody picked, 23 minutes after a talk with Alya: she gets it (R5), addressed.
    const nobody = await t.talk(
      [
        [null, "alya quanto ta seu limite de uso?", 23.4, [t.alya]],
        [t.alya, "Não consigo ver meu saldo por aqui.", 23],
      ],
      BOM_DIA,
      () => ({
        nouls: { "@tycho": 0.3, "@alya": 0.45 },
        needs: 0.7,
        best: "tycho",
        choice: { tycho: 0.83, alya: 0.12, none: 0.05 },
      }),
    );
    expect(nobody.selected).toEqual([t.alya.id]);
    expect(nobody.decision?.strategy).toBe("rule:default");
    expect(nobody.decision?.reason).toBe("follow-up; default; talking to; gyro: best @tycho (confidence 0.83)");
  });

  test("with no pick between agents to settle, nothing changes", async () => {
    const t = await privateRoom();
    const talkWithAlya: Said[] = [
      [null, "alya quanto ta seu limite de uso?", 23.4, [t.alya]],
      [t.alya, "Não consigo ver meu saldo por aqui.", 23],
    ];
    // The router picks Alya on its own: she may still pass.
    const build = await t.talk(talkWithAlya, "alguém sabe se o build de ontem passou?", () => ({
      nouls: { "@tycho": 0.2, "@alya": 0.6 },
      needs: 0.6,
      best: "alya",
    }));
    expect(build.selected).toEqual([t.alya.id]);
    expect(build.decision?.reason).toBe("gyro: best @alya (confidence 0.80)");
    // No agent needed, and Tycho picked only as a clear pick (0.84): Alya (0.62) wouldn't pass the need check alone.
    const remark = await t.talk(talkWithAlya, "o roadmap ficou bom", () => ({
      nouls: { "@tycho": 0.82, "@alya": 0.62 },
      needs: 0.3,
      best: "tycho",
      choice: { tycho: 0.5, alya: 0.3, none: 0.2 },
    }));
    expect(remark.selected).toEqual([t.tycho.id]);
    expect(remark.decision?.reason).toBe("gyro: best @tycho (confidence 0.50)");
  });

  test("after another agent was addressed, the message doesn't go back to the one before", async () => {
    const t = await privateRoom();
    const talkWithAlya: Said[] = [
      [null, "alya quanto ta seu limite de uso?", 28],
      [t.alya, "Não consigo ver meu saldo por aqui.", 27],
    ];
    // This time Gyro leans to Alya, as it leaned to Tycho that day.
    const leansToAlya = bomDia("alya", "tycho");
    // Tycho @mentioned, still working on it.
    const mentioned = await t.talk(
      [...talkWithAlya, [null, "@tycho cria uma task pra revisar o PR do checkout", 15]],
      BOM_DIA,
      leansToAlya,
    );
    expect(mentioned.selected).toEqual([t.tycho.id]);
    // Tycho asked by name, and he answered.
    const answered = await t.talk(
      [
        ...talkWithAlya,
        [null, "tycho, cria uma task pra revisar o PR do checkout", 15],
        [t.tycho, "Criei a task.", 14],
      ],
      BOM_DIA,
      leansToAlya,
    );
    expect(answered.selected).toEqual([t.tycho.id]);
    // Tycho asked by name a minute ago, and the router sent it to him: still at work, he hasn't answered yet.
    const working = await t.talk(
      [...talkWithAlya, [null, "tycho, cria uma task pra revisar o PR do checkout", 1, [t.tycho], { working: true }]],
      BOM_DIA,
      leansToAlya,
    );
    expect(working.selected).toEqual([t.tycho.id]);
  });

  test("a message that names another agent isn't kept for the one before, even when the step isn't sure it speaks to it", async () => {
    const t = await privateRoom();
    // Gyro only 0.55 sure it speaks to Tycho (under 0.6), and Tycho at 0.80, just under a clear pick.
    const { selected } = await t.talk(
      [
        [null, "alya quanto ta seu limite de uso?", 23.4, [t.alya]],
        [t.alya, "Não consigo ver meu saldo por aqui.", 23],
      ],
      `tycho ${BOM_DIA}`,
      () => ({
        nouls: { "@tycho": 0.75, "@alya": 0.576 },
        needs: 0.7,
        best: "tycho",
        choice: { tycho: 0.83, alya: 0.12, none: 0.05 },
        to: { tycho: 0.55, none: 0.45 },
      }),
    );
    expect(selected).toEqual([t.tycho.id]);
  });

  test("an agent the router sent a message to that stayed quiet wasn't talked to", async () => {
    const t = await privateRoom();
    // The room asked since; the router sent it to Tycho, who passed. This time Gyro leans to Alya.
    const { selected } = await t.talk(
      [
        [null, "alya quanto ta seu limite de uso?", 23.2, [t.alya]],
        [t.alya, "Não consigo ver meu saldo por aqui.", 22.8],
        [null, "alguém viu o jogo ontem?", 15, [t.tycho]],
      ],
      BOM_DIA,
      bomDia("alya", "tycho"),
    );
    expect(selected).toEqual([t.alya.id]);
  });

  test("a message of theirs the router hasn't decided on yet leaves whom they talk to unknown", async () => {
    const t = await privateRoom();
    const talkWithAlya: Said[] = [
      [null, "alya quanto ta seu limite de uso?", 23.4, [t.alya]],
      [t.alya, "Não consigo ver meu saldo por aqui.", 23],
    ];
    // Four seconds ago, past the quiet wait, and still being routed: the step decides, as it did that day.
    const pending = await t.talk(
      [...talkWithAlya, [null, "cria uma task pra revisar o PR do checkout", 4 / 60]],
      BOM_DIA,
      bomDia("tycho", "alya"),
    );
    expect(pending.selected).toEqual([t.tycho.id]);
    expect(pending.decision?.reason).toBe("gyro: best @tycho (confidence 0.83)");
    // A thank-you in two messages, decided as one (on the second) and sent to nobody, doesn't end the talk.
    const thanked = await t.talk(
      [...talkWithAlya, [null, "valeu", 20], [null, "ajudou muito", 20 - 1 / 600, []]],
      BOM_DIA,
      bomDia("tycho", "alya"),
      null,
      500,
    );
    expect(thanked.selected).toEqual([t.alya.id]);
  });

  test("a talk in another thread is that thread's, not the channel's", async () => {
    const t = await privateRoom();
    // Ana talked to Alya in the channel, then to Tycho in the thread of an older message. Gyro leans to Alya.
    const { selected } = await t.talk(
      [
        [null, "pessoal, revisão do contrato", 40],
        [null, "alya quanto ta seu limite de uso?", 23.2, [t.alya]],
        [t.alya, "Não consigo ver meu saldo por aqui.", 22.8],
        [null, "tycho, pode revisar isso?", 15, [t.tycho], { thread: 0 }],
        [t.tycho, "Revisei.", 14, undefined, { thread: 0 }],
      ],
      BOM_DIA,
      bomDia("alya", "tycho"),
    );
    expect(selected).toEqual([t.alya.id]);
  });

  test("an agent's message is unchanged: only a clear pick, the best one, and it may pass", async () => {
    const t = await privateRoom();
    // Ana last talked to Alya (who hasn't answered, so she can still be brought in), and the agent writes for her.
    const ask = await insertMessage(f.db, {
      orgId: f.org.id,
      channelId: f.general.id,
      author: { type: "person", userId: f.owner.id },
      body: "pede pra alguém criar minha rotina de bom dia às 8:30",
    });
    const [run] = await f.db.transaction((tx) => createAgentRuns(tx, ask, [f.agent.id], "mention"));
    const { selected, decision } = await t.talk(
      [[null, "@alya quanto ta seu limite de uso?", 23]],
      "alguém cria a rotina de bom dia do Heitor às 8:30?",
      () => ({ nouls: { "@tycho": 0.9, "@alya": 0.85 }, needs: 0.9, best: "tycho" }),
      { id: f.agent.id, runId: run?.id },
    );
    expect(selected).toEqual([t.tycho.id]);
    expect(decision?.reason).toBe("gyro: best @tycho (confidence 0.80)");
  });
});

describe("Gyro strategy end to end", () => {
  test("one request with a Noul per agent, a need Noul, a tie-break Choice and an addressee Choice; usage billed to the platform", async () => {
    f = await setup({ reply: () => ({ chunks: ["Deploy is green."] }) });
    const qa = await createAgent(
      f.db,
      f.owner.id,
      f.org.id,
      { name: "QA", handle: "qa", role: "Testing" },
      { model: "claude-sonnet-5-5" },
    );
    await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: f.general.id, agentId: qa.id });
    const gyro = fakeGyro(() => ({ nouls: { "@deimos": 0.81, "@qa": 0.2 }, needs: 0.9, best: "deimos" }));
    const handlers = createJobHandlers({
      ...f.jobDeps,
      router: { enabled: true, model: "claude-haiku-5-5", gyro: { key: "ts_secret", fetch: gyro.fetcher } },
    });
    const m = await post(f, "is the deploy green?");
    await drainOutbox(f.db, handlers);

    const req = gyro.requests[0];
    expect(req?.headers.get("authorization")).toBe("Bearer ts_secret");
    expect(req?.body).toMatchObject({ model: "jev-latest" });
    expect(Object.keys((req?.body.questions as object) ?? {}).sort()).toEqual([
      "addressee",
      "agent_0",
      "agent_1",
      "best_agent",
      "for_everyone",
      "needs_agent",
      "social",
    ]);
    expect(JSON.stringify(req?.body.state)).toContain("is the deploy green?");
    expect(f.provider.calls).toHaveLength(1); // only the agent's reply: no LLM router call

    const [decision] = await f.db.select().from(schema.routingDecisions);
    expect(decision).toMatchObject({
      strategy: "gyro",
      messageId: m.id,
      selectedAgentIds: [f.agent.id],
      needsAgentScore: 0.9,
    });
    const usage = (await f.db.select().from(schema.usageRecords)).find((u) => u.provider === "typesafe");
    expect(usage).toMatchObject({
      kind: "router",
      agentId: null,
      billedTo: "platform",
      inputTokens: 1200,
      costNanoUsd: gyroCostNanoUsd(1200),
    });
    expect(gyroCostNanoUsd(1_000_000)).toBe(42_000_000); // $0.042 per million input tokens
    // Through OpenRouter, what it reports each call cost (USD) is recorded, in nano-USD.
    expect(gyroCostOf({ input_tokens: 476, cost: 0.000019992 })).toBe(19_992);
    expect(gyroCostOf({ input_tokens: 1000, cost: 0.0000000016 })).toBe(2);
    expect(gyroCostOf({ input_tokens: 1000 })).toBe(42_000);
    expect(gyroCostOf({ input_tokens: 1000, cost: -1 })).toBe(42_000);
  });

  test("on a Gyro error the LLM strategy decides, and the decision says so", async () => {
    f = await setup({
      reply: (req) =>
        req.outputSchema
          ? { chunks: ['{"needs_agent":0.9,"scores":[{"handle":"deimos","score":0.9}],"reason":"r"}'] }
          : { chunks: ["ok"] },
    });
    const gyro = fakeGyro(() => new Error("down"));
    const handlers = createJobHandlers({
      ...f.jobDeps,
      router: { enabled: true, model: "claude-haiku-5-5", gyro: { key: "k", fetch: gyro.fetcher } },
    });
    await post(f, "help with the build?");
    await drainOutbox(f.db, handlers);
    const [decision] = await f.db.select().from(schema.routingDecisions);
    expect(decision).toMatchObject({
      strategy: "llm:claude-haiku-5-5",
      error: "gyro: TypeSafe answered 529",
      selectedAgentIds: [f.agent.id],
    });
  });

  test("conversation continuity: a follow-up without a mention goes to the agent just spoken to", async () => {
    f = await setup({ reply: () => ({ chunks: ["oi!"] }) });
    const gyro = fakeGyro((state) => ({
      nouls: { "@deimos": state.agent_just_talking === "@deimos" ? 0.35 : 0.2 },
      needs: 0.3,
    }));
    const handlers = createJobHandlers({
      ...f.jobDeps,
      router: { enabled: true, model: "claude-haiku-5-5", gyro: { key: "k", fetch: gyro.fetcher } },
    });
    await post(f, "oi @deimos");
    await drainOutbox(f.db, handlers);
    const followUp = await post(f, "e aí, tudo certo com o deploy?");
    await drainOutbox(f.db, handlers);
    expect(JSON.stringify(gyro.requests.at(-1)?.body.state)).toContain('"agent_just_talking":"@deimos"');
    const runs = await f.db.select().from(schema.agentRuns);
    expect(runs.map((r) => [r.trigger, r.triggerMessageId === followUp.id])).toContainEqual(["router", true]);
  });

  test("no pick: no agent.thinking, and message.routed with pickedBy []", async () => {
    f = await setup();
    const gyro = fakeGyro(() => ({ nouls: { "@deimos": 0.2 }, needs: 0.1 }));
    const handlers = createJobHandlers({
      ...f.jobDeps,
      router: { enabled: true, model: "claude-haiku-5-5", gyro: { key: "k", fetch: gyro.fetcher } },
    });
    const events = f.listen(f.general.id);
    const m = await post(f, "pessoal, almoço?");
    await drainOutbox(f.db, handlers);
    expect(events.some((e) => e.type === "agent.thinking")).toBe(false);
    expect(events).toContainEqual(
      expect.objectContaining({ type: "message.routed", messageId: m.id, seenBy: [f.agent.id], pickedBy: [] }),
    );
    expect(await f.db.select().from(schema.agentRuns)).toEqual([]);
  });

  test("with no Gyro key the LLM strategy decides at once, under its own name, and nothing calls TypeSafe", async () => {
    f = await setup({
      reply: (req) =>
        req.outputSchema
          ? { chunks: ['{"needs_agent":0.9,"scores":[{"handle":"deimos","score":0.9}],"reason":"r"}'] }
          : { chunks: ["ok"] },
    });
    const gyro = fakeGyro(() => ({ nouls: { "@deimos": 0.9 }, needs: 0.9 }));
    const key = createGyroKey({ db: f.db, keyWrapper: f.keyWrapper, keyWrappers: [f.keyWrapper] });
    const handlers = createJobHandlers({
      ...f.jobDeps,
      router: { enabled: true, model: "claude-haiku-5-5", gyro: { key, fetch: gyro.fetcher } },
    });
    await post(f, "help with the build?");
    await drainOutbox(f.db, handlers);
    const [decision] = await f.db.select().from(schema.routingDecisions);
    expect(decision).toMatchObject({ strategy: "llm:claude-haiku-5-5", error: null, selectedAgentIds: [f.agent.id] });
    expect(gyro.requests).toEqual([]);
  });

  test("named for who decides now: the cheap model with no key, Gyro once one is saved", async () => {
    f = await setup();
    const gyro = fakeGyro(() => ({ nouls: {}, needs: 0 }));
    const key = createGyroKey({ db: f.db, keyWrapper: f.keyWrapper, keyWrappers: [f.keyWrapper], fetch: gyro.fetcher });
    await key.ready();
    const routing = messageRouter({ ...f.jobDeps, router: { enabled: true, model: "m", gyro: { key } } });
    const llm = createLlmJudge({ gateway: f.gateway, resolveModel: async () => "m" });
    const judge = standingJudge(
      f.db,
      withJudgeFallback(createGyroJudge({ key, gateway: f.gateway }), llm, () => key.usable()),
    );
    expect([routing?.strategy.name, judge.name]).toEqual(["llm", "llm"]);
    await key.save("ts_named_key_1", f.owner.id);
    expect([routing?.strategy.name, judge.name]).toEqual(["gyro", "gyro"]);
  });

  test("out of credit: the LLM strategy decides, and Gyro isn't called again for 30 minutes", async () => {
    f = await setup({
      reply: (req) =>
        req.outputSchema ? { chunks: ['{"needs_agent":0.1,"scores":[],"reason":"r"}'] } : { chunks: ["ok"] },
    });
    let clock = Date.now();
    const key = createGyroKey({
      db: f.db,
      keyWrapper: f.keyWrapper,
      keyWrappers: [f.keyWrapper],
      envKey: "ts_broke_key",
      now: () => clock,
    });
    let calls = 0;
    const broke = (async () => {
      calls++;
      return Response.json({ detail: { error_type: "billing_error", message: "No credit left" } }, { status: 402 });
    }) as unknown as typeof fetch;
    const handlers = createJobHandlers({
      ...f.jobDeps,
      router: { enabled: true, model: "claude-haiku-5-5", gyro: { key, fetch: broke } },
    });
    await post(f, "anyone around?");
    await drainOutbox(f.db, handlers);
    expect(calls).toBe(1);
    expect((await key.view()).state).toBe("no_credit");
    await post(f, "still there?");
    await drainOutbox(f.db, handlers);
    expect(calls).toBe(1);
    clock += 30 * 60_000;
    await post(f, "and now?");
    await drainOutbox(f.db, handlers);
    expect(calls).toBe(2);
    const decisions = await f.db.select().from(schema.routingDecisions);
    expect(decisions.map((d) => d.strategy)).toEqual(Array(3).fill("llm:claude-haiku-5-5"));
    expect(decisions.map((d) => d.error).sort()).toEqual([
      "gyro: TypeSafe answered 402",
      "gyro: TypeSafe answered 402",
      null,
    ]);
  });

  test("agents' messages never reach the router", async () => {
    f = await setup();
    const gyro = fakeGyro(() => ({ nouls: {}, needs: 1 }));
    const handlers = createJobHandlers({
      ...f.jobDeps,
      router: { enabled: true, model: "m", gyro: { key: "k", fetch: gyro.fetcher } },
    });
    await f.db.transaction((tx) =>
      insertMessage(tx, {
        orgId: f.org.id,
        channelId: f.general.id,
        author: { type: "agent", agentId: f.agent.id, runId: crypto.randomUUID(), hop: 1 },
        body: "done",
      }),
    );
    await drainOutbox(f.db, handlers);
    expect(gyro.requests).toEqual([]);
  });
});

describe("a message for the agents always gets one (R5)", () => {
  /** Who wrote a line: Ana, Bruno or an agent; `routedTo` with the `strategy` that sent it there (gyro by default). */
  type Line = [
    by: "ana" | "bruno" | { id: string },
    text: string,
    minutesAgo: number,
    routedTo?: string[],
    strategy?: string,
  ];

  /** #engenharia with Ana and Bruno, and Cosmo (Deimos) and Alya (Design); Tycho (PM) is in the workspace. */
  async function room() {
    f = await setup();
    const bruno = await addMember(f.db, f.org.id, "member", "Bruno");
    const make = (name: string, role: string) =>
      createAgent(
        f.db,
        f.owner.id,
        f.org.id,
        { name, handle: name.toLowerCase(), role, credentialId: f.credential.id },
        { model: "claude-sonnet-5-5" },
      );
    const cosmo = await make("Cosmo", "Deimos");
    const alya = await make("Alya", "Design");
    const tycho = await make("Tycho", "PM");
    let n = 0;
    async function talk(before: Line[], body: string, answer: Parameters<typeof fakeGyro>[0], by: Line[0] = "ana") {
      n += 1;
      const now = Date.now();
      const channel = await createChannel(f.db, f.owner.id, f.org.id, { name: `engenharia-${n}` });
      await addChannelMember(f.db, f.owner.id, f.org.id, channel.id, { userId: bruno.id });
      for (const a of [cosmo, alya]) await addChannelMember(f.db, f.owner.id, f.org.id, channel.id, { agentId: a.id });
      const say = async ([author, text, minutesAgo, routedTo, strategy]: Line) => {
        const m = await insertMessage(f.db, {
          orgId: f.org.id,
          channelId: channel.id,
          author:
            typeof author === "object"
              ? { type: "agent", agentId: author.id, runId: null, hop: 1, stretchId: null }
              : { type: "person", userId: author === "bruno" ? bruno.id : f.owner.id },
          body: text,
          createdAt: new Date(now - minutesAgo * 60_000),
        });
        if (routedTo) {
          await f.db.insert(schema.routingDecisions).values({
            orgId: f.org.id,
            channelId: channel.id,
            messageId: m.id,
            strategy: strategy ?? "gyro",
            candidates: [],
            selectedAgentIds: routedTo,
            createdAt: new Date(now - minutesAgo * 60_000),
          });
        }
        return m;
      };
      for (const line of before) await say(line);
      const m = await say([by, body, 0]);
      const strategy = createGyroRouterStrategy({
        key: "k",
        recordUsage: async () => {},
        fetch: fakeGyro(answer).fetcher,
      });
      const routed = await routeMessage(
        { db: f.db, strategy, policy: { ...DEFAULT_ROUTER_POLICY, maxHops: 3 } },
        { orgId: f.org.id, messageId: m.id },
      );
      const [decision] = await f.db
        .select()
        .from(schema.routingDecisions)
        .where(eq(schema.routingDecisions.messageId, m.id));
      return { ...routed, decision };
    }
    return { cosmo, alya, tycho, talk };
  }

  /** Low need, every agent under the bar: what Gyro said for "vocês se enrolaram muito". */
  const low =
    (needs: number, best = "none", confidence = 0.46) =>
    () => ({
      nouls: { "@cosmo": 0.25, "@alya": 0.2, "@tycho": 0.15 },
      needs,
      best,
      choice: { [best]: confidence },
    });

  test("a complaint to the agents and a short 'Entenderam?' go to the agent the person talks with", async () => {
    const r = await room();
    const talk: Line[] = [
      ["ana", "cosmo, olha o build que quebrou", 6, [r.cosmo.id]],
      [{ id: r.cosmo.id }, "Olhei, é o teste de login.", 5],
    ];
    const complaint = await r.talk(
      talk,
      "Eu mesmo peguei e fiz tudo no meu computador, vocês se enrolaram muito.",
      low(0.3, "cosmo"),
    );
    expect(complaint.selected).toEqual([r.cosmo.id]);
    expect(complaint.decidedBy).toEqual({ step: "rule", rule: "default" });
    expect(complaint.decision?.strategy).toBe("rule:default");
    expect(complaint.decision?.reason).toStartWith("follow-up; default; talking to; gyro:");
    // Right after it, with a pick of nobody and a need under the bar: the question mark keeps it out of the ack guard.
    const asked = await r.talk(
      [...talk, ["ana", "Eu mesmo fiz tudo, vocês se enrolaram muito.", 1, [r.cosmo.id], "rule:default"]],
      "Entenderam?",
      low(0.2),
    );
    expect(asked.selected).toEqual([r.cosmo.id]);
    expect(asked.decision?.reason).toStartWith("follow-up; default; talking to");
  });

  test("a thank-you after the answer gets nobody (the ack guard)", async () => {
    const r = await room();
    const thanks = await r.talk(
      [
        ["ana", "cosmo, olha o build que quebrou", 6, [r.cosmo.id]],
        [{ id: r.cosmo.id }, "Corrigi, já está verde.", 1],
      ],
      "valeu",
      low(0.1),
    );
    expect(thanks.selected).toEqual([]);
    expect(thanks.runs).toEqual([]);
  });

  test("people talking among themselves get nobody: an answer right after a colleague, or a message to a person", async () => {
    const r = await room();
    const answer = await r.talk([["ana", "bruno, consegue revisar até amanhã?", 1]], "consigo sim", low(0.3), "bruno");
    expect(answer.selected).toEqual([]);
    // The same words with no colleague before them are for the agents: the best placed answers.
    expect((await r.talk([], "consigo sim", low(0.3), "bruno")).selected).toEqual([r.cosmo.id]);
    expect((await r.talk([], "boa tarde bruno", low(0.3))).selected).toEqual([]);
  });

  test("'vocês viram o erro?' right after a colleague: nobody, unless Gyro hears it said to every agent", async () => {
    const r = await room();
    const before: Line[] = [["bruno", "o deploy quebrou de novo", 1]];
    const said = (everyone: number) => () => ({ ...low(0.4)(), everyone });
    expect((await r.talk(before, "vocês viram o erro no deploy?", said(0.2))).selected).toEqual([]);
    const toAll = await r.talk(before, "vocês viram o erro no deploy?", said(0.6));
    expect(toAll.selected).toEqual([r.cosmo.id]);
    expect(toAll.decision?.reason).toStartWith("default; best");
  });

  test("no talk: the best placed agent; a talk with an agent comes first", async () => {
    const r = await room();
    const toAlya = await r.talk([], "alguém consegue olhar a tela de login?", low(0.3, "alya", 0.4));
    expect(toAlya.selected).toEqual([r.alya.id]);
    expect(toAlya.decidedBy).toEqual({ step: "rule", rule: "default" });
    expect(toAlya.decision?.reason).toStartWith("default; best; gyro:");
    const backToAlya = await r.talk(
      [
        ["ana", "alya, revisa o layout da tela de login", 12.4, [r.alya.id]],
        [{ id: r.alya.id }, "Revisei, mandei os ajustes.", 12],
      ],
      "e a tela de cadastro, consegue olhar também?",
      low(0.3, "cosmo", 0.4),
    );
    expect(backToAlya.selected).toEqual([r.alya.id]);
    expect(backToAlya.decision?.reason).toStartWith("follow-up; default; talking to");
  });

  test("a default pick is no talk: the next message is picked again, not kept with that agent", async () => {
    const r = await room();
    const next = await r.talk(
      [
        ["ana", "alguém consegue olhar a tela de login?", 15, [r.alya.id], "rule:default"],
        [{ id: r.alya.id }, "Olhei, está ok.", 14],
      ],
      "e o build de ontem passou?",
      low(0.3, "cosmo", 0.4),
    );
    expect(next.selected).toEqual([r.cosmo.id]);
    expect(next.decision?.reason).toStartWith("default; best");
  });

  test("at most a few default picks a channel an hour; past them, nobody", async () => {
    const r = await room();
    const picks = (count: number): Line[] =>
      Array.from({ length: count }, (_, i) => ["ana", `pergunta ${i}`, 59 - i, [r.alya.id], "rule:default"] as Line);
    const asked = "alguém consegue olhar a tela de login?";
    expect((await r.talk(picks(DEFAULT_PICKS_PER_HOUR - 1), asked, low(0.3, "alya"))).selected).toEqual([r.alya.id]);
    expect((await r.talk(picks(DEFAULT_PICKS_PER_HOUR), asked, low(0.3, "alya"))).selected).toEqual([]);
  });

  test("an agent's message never gets a default pick; a router failure is never silence for a person", async () => {
    const r = await room();
    const byAgent = await r.talk([], "alguém de infra saberia dizer?", low(0.9, "alya"), { id: r.cosmo.id });
    expect(byAgent.selected).toEqual([]);
    const down = () => new Error("down");
    // Nothing could read it: the best placed agent, with no scores the oldest.
    const failed = await r.talk([], "alguém viu o relatório?", down);
    expect(failed).toMatchObject({ selected: [r.cosmo.id], decidedBy: { step: "rule", rule: "default" } });
    expect(failed.decision?.strategy).toBe("rule:default");
    expect(failed.decision?.error).toContain("gyro:");
    // ...or the one that spoke here last.
    const spoke = await r.talk([[{ id: r.alya.id }, "Subi o novo layout.", 3]], "alguém viu o relatório?", down);
    expect(spoke.selected).toEqual([r.alya.id]);
    // Still nobody for a person, a colleague's talk or an ack.
    expect((await r.talk([], "boa tarde bruno", down)).selected).toEqual([]);
    expect((await r.talk([["bruno", "bora almoçar?", 1]], "bora sim", down)).selected).toEqual([]);
    expect((await r.talk([], "ok", down)).selected).toEqual([]);
  });
});

describe("Gyro on a social message", () => {
  test("end to end: 'boa noite pessoal' gets no reaction and no run; 'alô???' after it gets one agent's answer", async () => {
    f = await setup({ reply: () => ({ chunks: ["Boa noite! Tô aqui."] }) });
    const qa = await createAgent(
      f.db,
      f.owner.id,
      f.org.id,
      { name: "QA", handle: "qa" },
      { model: "claude-sonnet-5-5" },
    );
    await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: f.general.id, agentId: qa.id });
    // Bruno is here too, silent: alone with the team, the goodnight would get an answer (ADR 0137 §5).
    const bruno = await addMember(f.db, f.org.id, "member", "Bruno");
    await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: f.general.id, userId: bruno.id });
    const gyro = fakeGyro((state) =>
      JSON.stringify(state.latest_message).includes("alô???")
        ? {
            nouls: { "@deimos": 0.3, "@qa": 0.2 },
            needs: 0.7,
            best: "deimos",
            social: { choice: "none", confidence: 0.9 },
          }
        : { nouls: { "@deimos": 0.05, "@qa": 0.05 }, needs: 0.05, social: { choice: "🌙", confidence: 0.9 } },
    );
    const handlers = createJobHandlers({
      ...f.jobDeps,
      router: { enabled: true, model: "claude-haiku-5-5", gyro: { key: "k", fetch: gyro.fetcher } },
    });
    const night = await post(f, "boa noite pessoal");
    await drainOutbox(f.db, handlers);
    // A goodnight to the room: no agent's 🌙 (only one spoken to an agent gets it).
    expect((await f.db.select().from(schema.messageReactions)).filter((r) => r.messageId === night.id)).toEqual([]);
    expect(await f.db.select().from(schema.agentRuns)).toEqual([]);

    const insist = await post(f, "alô???");
    await drainOutbox(f.db, handlers);
    expect((await f.db.select().from(schema.messageReactions)).filter((r) => r.messageId === insist.id)).toEqual([]);
    const runs = await f.db.select().from(schema.agentRuns);
    expect(runs.map((r) => [r.agentId, r.triggerMessageId])).toEqual([[f.agent.id, insist.id]]);
    expect(f.provider.calls).toHaveLength(1); // only the agent's answer: Gyro decided both, no LLM router call
  });
});
