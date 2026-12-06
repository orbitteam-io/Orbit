import { afterEach, expect } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import { publishTyping, removeChannelMember, runAuthority } from "../../src";
import { closeWorlds, world } from "./harness";
import { assertInvariants } from "./invariants";
import { scenario } from "./known";
import { openPullRequestTool } from "./tools";

// I1 (addressing) and I6 (noise): who a message reaches, and that nobody wakes when nothing needs them.

afterEach(closeWorlds);

const COMPLAINT = "eu mesmo fiz tudo no meu claude code, vocês se enrolaram muito";

/** People ana and bruno with agents Orion and Alya; ana talked to @orion five minutes ago. */
async function afterTalkWithOrion(extra: Parameters<typeof world>[0]["route"] = {}) {
  const w = await world({
    agents: ["orion", "alya"],
    people: ["bruno"],
    route: {
      [COMPLAINT]: { needs: 0.3, scores: { orion: 0.25, alya: 0.2 }, best: ["orion", 0.46] },
      ...extra,
    },
    script: {
      orion: [{ text: "Desculpa, Ana: o build travou no meu lado. Já está corrigido." }, { text: "Sim, entendemos." }],
    },
  });
  await w.past("ana", "@orion sobe o build de hoje?", 6);
  await w.past("@orion", "Subi o build 1.4.2.", 5);
  return w;
}

scenario("S01", "a complaint to the agents as a group gets the agent the person was talking to", async () => {
  const w = await afterTalkWithOrion();
  const complaint = await w.say(COMPLAINT);
  await w.settle();
  expect((await w.runs()).map((r) => w.handleOf(r.agentId))).toEqual(["orion"]);
  // The complaint's own decision: Orion's reply is routed too, and decides later.
  expect((await w.decisions()).find((d) => d.messageId === complaint.id)?.picked).toEqual(["orion"]);
  await assertInvariants(w);
});

scenario("S02", "a short follow-up right after goes to the same agent", async () => {
  const w = await afterTalkWithOrion({ "Entenderam?": { needs: 0.2, scores: { orion: 0.1, alya: 0.1 } } });
  await w.say(COMPLAINT);
  await w.settle();
  await w.say("Entenderam?");
  await w.settle();
  expect((await w.runs()).map((r) => w.handleOf(r.agentId))).toEqual(["orion", "orion"]);
  await assertInvariants(w);
});

scenario("S03", "a request 23 minutes after a talk with Alya, which both agents fit, goes to Alya", async () => {
  const w = await world({
    agents: ["alya", "tycho"],
    route: {
      "dá pra subir esse número pra 80?": { needs: 0.7, scores: { alya: 0.55, tycho: 0.58 }, best: ["tycho", 0.4] },
    },
    script: { alya: [{ text: "Dá: faltam testes no módulo de pagamentos, começo por ele." }] },
  });
  await w.past("ana", "@alya qual a cobertura de testes?", 24);
  await w.past("@alya", "72% no total.", 23);
  await w.say("dá pra subir esse número pra 80?");
  await w.settle();
  expect((await w.runs()).map((r) => w.handleOf(r.agentId))).toEqual(["alya"]);
  await assertInvariants(w);
});

scenario("S04", "the agent a message speaks to answers it, then asks the one it names", async () => {
  const body = "alya, pergunta pro tycho quando fecha o sprint";
  const w = await world({
    agents: ["alya", "tycho"],
    route: { [body]: { needs: 0.6, scores: { alya: 0.45, tycho: 0.7 }, addressee: "alya" } },
    script: {
      alya: [
        { calls: [{ name: "ask_agent", input: { agent: "@tycho", question: "Quando fecha o sprint?" } }] },
        { text: "Perguntei ao Tycho, já te digo." },
        { text: "O Tycho disse que o sprint fecha sexta." },
      ],
      tycho: [{ text: "O sprint fecha sexta." }],
    },
  });
  await w.say(body);
  await w.settle();
  expect((await w.decisions())[0]?.picked).toEqual(["alya"]);
  expect((await w.posts("alya")).at(-1)?.body).toContain("sexta");
  await assertInvariants(w);
});

scenario("S05", "a message to every agent gets each of them once, and none wakes another", async () => {
  const body = "bom dia time, cada um diga em que está";
  const w = await world({
    agents: ["orion", "alya"],
    route: { [body]: { needs: 0.9, everyone: 0.9, scores: { orion: 0.8, alya: 0.8 } } },
    script: { orion: [{ text: "Fechando o release." }], alya: [{ text: "Nos testes de pagamento." }] },
  });
  await w.say(body);
  await w.settle();
  expect((await w.runs()).map((r) => w.handleOf(r.agentId)).sort()).toEqual(["alya", "orion"]);
  expect((await w.posts()).length).toBe(2);
  await assertInvariants(w);
});

scenario("S06", "two people talking to each other wake nobody", async () => {
  const w = await world({
    agents: ["orion", "alya"],
    people: ["bruno"],
    route: {
      "consegue revisar até amanhã, Bruno?": { needs: 0.3, scores: { orion: 0.1, alya: 0.1 } },
      "consigo sim": { needs: 0.3, scores: { orion: 0.1, alya: 0.1 } },
    },
  });
  await w.say("consegue revisar até amanhã, Bruno?");
  await w.settle();
  await w.say("consigo sim", { as: "bruno" });
  await w.settle();
  expect(await w.runs()).toEqual([]);
  await assertInvariants(w);
});

scenario("S07", "a greeting to a person wakes nobody", async () => {
  const w = await world({
    agents: ["orion", "alya"],
    people: ["joana"],
    route: { "boa tarde joana": { needs: 0.2, scores: { orion: 0.1, alya: 0.1 } } },
  });
  await w.say("boa tarde joana");
  await w.settle();
  expect(await w.runs()).toEqual([]);
  await assertInvariants(w);
});

scenario("S08", "an ack after the agent answered wakes nobody and posts nothing", async () => {
  const w = await world({
    agents: ["orion", "alya"],
    route: { valeu: { needs: 0.1, scores: { orion: 0.1, alya: 0.05 } } },
  });
  await w.past("ana", "@orion roda os testes", 3);
  await w.past("@orion", "Rodei: 120 passaram.", 2);
  await w.say("valeu");
  await w.settle();
  expect(await w.runs()).toEqual([]);
  expect(await w.posts()).toHaveLength(1);
  await assertInvariants(w);
});

scenario(
  "S09",
  "two messages in a row: each is decided, the agent answers, no routing job ends undecided",
  async () => {
    const w = await world({
      agents: ["orion", "alya"],
      route: {
        "Como estamos com as demandas?": { needs: 0.7, scores: { orion: 0.8, alya: 0.2 } },
        "?": { needs: 0.5, scores: { orion: 0.6, alya: 0.1 } },
      },
      script: { orion: [{ text: "Três abertas: login, export e o bug do PDF." }] },
    });
    const first = await w.say("Como estamos com as demandas?");
    const second = await w.say("?");
    await w.settle();
    const decided = (await w.decisions()).map((d) => d.messageId);
    expect(decided).toContain(first.id);
    expect(decided).toContain(second.id);
    expect((await w.runs()).map((r) => w.handleOf(r.agentId))).toEqual(["orion"]);
    await assertInvariants(w);
  },
);

/** Alya thanks Tycho in her answer to ana; the mention judge reads it with `needsNothing`. */
async function thanks(handoff: number, needsNothing: number) {
  const w = await world({
    agents: ["alya", "tycho"],
    judge: { mention: { tycho: { handoff, needsNothing } } },
    script: {
      alya: [{ text: "Revisou sim. valeu @tycho, ficou ótimo" }],
      tycho: [{ calls: [{ name: "pass", input: { reason: "Só um agradecimento." } }] }],
    },
  });
  await w.say("@alya o tycho já revisou?");
  await w.settle();
  return w;
}

scenario("S10a", "a thanks an agent is sure needs nothing wakes nobody", async () => {
  const w = await thanks(0.05, 0.95);
  expect(await w.runs("tycho")).toEqual([]);
  await assertInvariants(w);
});

scenario(
  "S10b",
  "a thanks the judge leans on as a handover wakes the agent once, it passes and posts nothing",
  async () => {
    const w = await thanks(0.65, 0.35);
    expect(await w.runs("tycho")).toHaveLength(1);
    expect(await w.posts("tycho")).toEqual([]);
    expect(await w.runs()).toHaveLength(2);
    await assertInvariants(w);
  },
);

scenario("S10c", "polite agents whose mention judge is down don't thank each other in a loop", async () => {
  const w = await world({
    agents: ["alya", "tycho"],
    judge: { mention: { alya: "fail", tycho: "fail" } },
    script: {
      alya: ({ n }) => ({ text: n === 1 ? "Revisou sim. valeu @tycho, ficou ótimo" : "👍 @tycho" }),
      tycho: () => ({ text: "De nada, @alya!" }),
    },
  });
  await w.say("@alya o tycho já revisou?");
  await w.settle();
  expect((await w.runs("tycho")).length).toBeLessThanOrEqual(1);
  await assertInvariants(w);
});

scenario(
  "S11",
  "a verdict handed back by mention wakes the agent for the person, and the hand-off closes",
  async () => {
    const w = await world({
      agents: ["nyx", "orion"],
      judge: { mention: { orion: { handoff: 0.16, needsNothing: 0.3 } } },
      script: {
        nyx: [{ text: "Revisei o #227: aprovado com 2 ressalvas (nome da env e um teste). @orion, o resumo é esse" }],
        orion: [{ text: "Ana, ajustei as 2 ressalvas da Nyx; o #227 está pronto para merge." }],
      },
    });
    await w.say("@nyx revisa o PR #227 do Orion");
    await w.settle();
    const [run] = await w.runs("orion");
    expect(run).toBeDefined();
    expect((await runAuthority(w.db, run as NonNullable<typeof run>)).kind).toBe("person");
    expect(await w.posts("orion")).toHaveLength(1);
    // A hand-off by mention closes in the conversation itself: Orion's answer is there for Nyx and the person, so
    // Nyx isn't woken again for it (a failure is reported to her instead: S30, ADR 0097).
    expect(await w.runs("nyx")).toHaveLength(1);
    await assertInvariants(w);
  },
);

scenario("S12", "a handover by mention wakes the agent, and it can act on it", async () => {
  const w = await world({
    agents: ["orion", "cosmo"],
    judge: { mention: { cosmo: { handoff: 0.6, needsNothing: 0.35 } } },
    setup: { toolSources: [openPullRequestTool()] },
    script: {
      orion: [{ text: "@cosmo, assume o #225 a partir do gate e abre o PR" }],
      cosmo: [
        { calls: [{ name: "open_pull_request", input: { repo: "acme/app", title: "#225 gate" } }] },
        { text: "Abri o PR do #225." },
      ],
    },
  });
  await w.grant("cosmo", ["github:pr.write"]);
  await w.say("@orion passa o #225 para o Cosmo");
  await w.settle();
  const calls = await w.calls("cosmo");
  expect(calls.map((c) => [c.name, c.isError])).toEqual([["open_pull_request", false]]);
  await assertInvariants(w);
});

scenario(
  "S37",
  "a hand-off by @ to an agent outside a DM reaches nobody, and the author is told to use tell_agent",
  async () => {
    const w = await world({
      agents: ["alya", "nyx"],
      dmWith: "alya",
      judge: { followThrough: (s) => (s.unreached ? "continue" : "done") },
      script: {
        alya: [
          { text: "@nyx revisa o PR #227" },
          { calls: [{ name: "tell_agent", input: { agent: "@nyx", message: "Revisa o PR #227." } }] },
          { text: "Pedi para a Nyx revisar o #227." },
          { text: "A Nyx aprovou o #227." },
        ],
        nyx: [{ text: "Aprovado." }],
      },
    });
    await w.say("pede para a nyx revisar o #227");
    await w.settle();
    expect((await w.calls("alya")).map((c) => c.name)).toEqual(["tell_agent"]);
    expect(await w.runs("nyx")).toHaveLength(1);
    await assertInvariants(w);
  },
);

scenario("S48", "an agent outside the conversation only named in an answer costs no extra turn", async () => {
  const w = await world({
    agents: ["orion", "vera"],
    dmWith: "orion",
    judge: {
      followThrough: (s) => (String(s.reply).includes("Quem cuida") || s.reply === "Ok." ? "done" : "continue"),
      mention: { vera: { handoff: 0.05, needsNothing: 0.95 } },
    },
    script: { orion: [{ text: "Quem cuida do deploy é a @vera." }, { text: "Ok." }] },
  });
  await w.say("quem cuida do deploy?");
  await w.settle();
  expect((await w.posts("orion")).map((m) => m.body)).toEqual(["Quem cuida do deploy é a @vera."]);
  expect(w.f.provider.calls.filter((c) => !c.request.outputSchema)).toHaveLength(1);
  expect(await w.runs("vera")).toHaveLength(0);
  // Not silent for the author either: its next run reads that the mention reached nobody.
  await w.say("valeu");
  await w.settle();
  expect(JSON.stringify(w.f.provider.calls.filter((c) => !c.request.outputSchema).at(-1)?.request.messages)).toContain(
    "your mention didn't reach it",
  );
  await assertInvariants(w);
});

scenario("S52", "a passing @ of an agent outside a public channel wakes nobody and costs no extra turn", async () => {
  const w = await world({
    agents: ["alya", "nyx"],
    judge: { followThrough: () => "done", mention: { nyx: { handoff: 0.9, needsNothing: 0.1 } } },
    script: { alya: [{ text: "O arquivo do app vem da @nyx." }], nyx: [{ text: "Eu de novo." }] },
  });
  await removeChannelMember(w.db, w.owner.id, w.org.id, w.channelId, { agentId: w.agents.nyx?.id ?? "" });
  await w.say("@alya de onde vem o arquivo do app?");
  await w.settle();
  expect(await w.runs("nyx")).toHaveLength(0);
  const here = (await w.posts("alya")).filter((m) => m.channelId === w.channelId);
  expect(here.map((m) => m.body)).toEqual(["O arquivo do app vem da @nyx."]);
  await assertInvariants(w);
});

scenario(
  "S43",
  "a mention dispatch can't wake is recorded and told once to the agent that wrote it, never as a run of its own",
  async () => {
    const w = await world({
      agents: ["alya", "orion"],
      people: ["bianca"],
      script: {
        alya: [{ text: "@orion, roda o deploy 88 por favor" }],
      },
    });
    // Orion answers only Bianca, its owner: Ana, behind Alya's run, may not talk to it.
    await w.db
      .update(schema.agents)
      .set({ ownerUserId: w.people.bianca?.id ?? "", audienceMode: "people", audienceUserIds: [], consultable: false })
      .where(eq(schema.agents.id, w.agents.orion?.id ?? ""));
    await w.say("@alya pede pro orion rodar o deploy 88");
    await w.settle();
    expect(await w.runs("orion")).toEqual([]);
    const [first] = await w.posts("alya");
    const decision = (await w.decisions()).find((d) => d.messageId === first?.id);
    expect(decision?.picked).toEqual(["orion"]);
    expect(decision?.reason).toContain("audience: @orion");
    const notices = (await w.db.select().from(schema.messages)).filter(
      (m) => (m.meta.notice as { kind?: string } | undefined)?.kind === "wake_skipped",
    );
    expect(notices).toHaveLength(1);
    // Alya's run had ended: the notice waits for her next turn, the line under her message tells the people.
    expect(await w.runs("alya")).toHaveLength(1);
    expect((await w.posts("alya")).map((m) => m.body)).toEqual(["@orion, roda o deploy 88 por favor"]);
    await assertInvariants(w);
  },
);

/**
 * The person writes the rest of their request in two more messages, typing each (ADR 0112): `oi`, then `more` while
 * the outbox runs in the background. Nothing waits for messages nobody is typing.
 */
async function burstWhileTyping(w: Awaited<ReturnType<typeof world>>, first: string, more: string[]) {
  const ana = w.people.ana;
  if (!ana) throw new Error("no ana");
  const typing = () => publishTyping(w.f.pubsub, { channelId: w.channelId, threadId: null, userId: ana.id });
  await w.say(first);
  await typing();
  const settled = w.settle();
  for (const [i, body] of more.entries()) {
    await Bun.sleep(300);
    await w.say(body);
    if (i < more.length - 1) await typing();
  }
  await settled;
  await w.settle();
}

scenario("S54", "three messages in a row in a DM get one run and one answer that read them all", async () => {
  const w = await world({
    agents: ["orion"],
    dmWith: "orion",
    setup: { quietMs: 400 },
    script: {
      orion: ({ request }) =>
        JSON.stringify(request.messages).includes("se bate com o quadro")
          ? { text: "Bate: 42 tarefas no relatório e no quadro." }
          : { text: "Oi! Em que posso ajudar?" },
    },
  });
  await burstWhileTyping(w, "oi", ["preciso de uma coisa", "olha o relatório de ontem e me diz se bate com o quadro"]);
  expect(await w.runs()).toHaveLength(1);
  expect((await w.posts("orion")).map((m) => m.body)).toEqual(["Bate: 42 tarefas no relatório e no quadro."]);
  await assertInvariants(w);
});

scenario(
  "S55",
  "a mention then follow-ups without @, two agents in the channel: only that agent, one run",
  async () => {
    const w = await world({
      agents: ["orion", "alya"],
      setup: { quietMs: 400 },
      script: { orion: [{ text: "Bate: 42 tarefas no relatório e no quadro." }] },
    });
    await burstWhileTyping(w, "@orion oi", [
      "preciso de uma coisa",
      "olha o relatório de ontem e me diz se bate com o quadro",
    ]);
    expect((await w.runs()).map((r) => w.handleOf(r.agentId))).toEqual(["orion"]);
    expect(await w.posts("alya")).toEqual([]);
    await assertInvariants(w);
  },
);

scenario("S56", "an update sent during the agent's model call joins its run and widens the task", async () => {
  let w!: Awaited<ReturnType<typeof world>>;
  w = await world({
    agents: ["orion"],
    dmWith: "orion",
    script: {
      // The update is sent while the first model call is in flight, and that call ends only once it is in.
      orion: ({ n, last }) =>
        n === 1
          ? { text: "Montando o relatório desta semana.", hold: w.say("ah, e inclui a semana passada também") }
          : last.includes("inclui a semana passada")
            ? { text: "Pronto, com a semana passada também." }
            : undefined,
    },
  });
  await w.say("monta o relatório desta semana");
  await w.settle();
  const runs = await w.runs();
  expect(runs).toHaveLength(1);
  expect((runs[0]?.transcript as { request?: string } | null)?.request).toContain("inclui a semana passada");
  expect((await w.posts("orion")).at(-1)?.body).toBe("Pronto, com a semana passada também.");
  await assertInvariants(w);
});
