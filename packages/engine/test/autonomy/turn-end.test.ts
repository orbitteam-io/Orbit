import { afterEach, expect } from "bun:test";
import { schema } from "@cyryx-orbit/db";
import { addChannelMember, createChannel, decideApproval, postPersonMessage, runAuthority } from "../../src";
import { ALL_GITHUB_SCOPES, fakeGithub } from "../tool-fixtures";
import { closeWorlds, type World, world } from "./harness";
import { assertInvariants } from "./invariants";
import { scenario } from "./known";
import { deployTool } from "./tools";

// I2 (no idle end) and its bounds (I6): every turn ends working, waiting on something visible, or done.

afterEach(closeWorlds);

const nudges = async (w: World, kind: string) =>
  (await w.steps((await w.runs()).map((r) => r.id))).filter((s) => s.data.nudged === kind).length;

const openQuestions = async (w: World) =>
  (await w.db.select().from(schema.agentQuestions)).filter((q) => q.status === "open");

scenario("S17", "an unkept promise gets one nudge; a turn that set up its waker is not nudged again", async () => {
  const w = await world({
    agents: ["orion"],
    judge: {
      followThrough: (s) => (String(s.reply).startsWith("Agora começo") ? "continue" : "done"),
    },
    script: {
      orion: [
        { text: "Agora começo o #4." },
        {
          text: "Comecei o #4; volto em 30 minutos com o resultado.",
          calls: [{ name: "follow_up", input: { minutes: 30, note: "Ver o #4 e reportar.", about: "o #4" } }],
        },
        { text: "Comecei o #4; volto em 30 minutos com o resultado." },
        { text: "O #4 está pronto: o export agora gera o PDF." },
      ],
    },
  });
  await w.say("@orion e o #4?");
  await w.settle();
  await w.advance(31);
  expect(await nudges(w, "promise")).toBe(1);
  expect(w.judgedAs("follow_through")).toHaveLength(2);
  expect((await w.posts("orion")).at(-1)?.body).toContain("pronto");
  await assertInvariants(w);
});

scenario("S18", "a blocker described, then asked when told: a question card the person is notified of", async () => {
  const blocker =
    "O que falta: 1. Script de migração. 2. Preciso de uma credencial read-only do banco e de um teste no Teams. Termino o script e te mostro.";
  const asked = "Pode me passar uma credencial read-only do banco e rodar um teste no Teams?";
  const w = await world({
    agents: ["orion"],
    judge: { followThrough: () => "ask" },
    script: { orion: [{ text: blocker }, { text: asked }] },
  });
  await w.say("@orion como está a integração com o Teams?");
  await w.settle();
  const [run] = await w.runs("orion");
  expect(run?.status).toBe("waiting_input");
  expect(await openQuestions(w)).toHaveLength(1);
  const notified = (await w.db.select().from(schema.notifications)).filter((n) => n.kind === "agent_question");
  expect(notified.map((n) => n.userId)).toEqual([w.owner.id]);
  await assertInvariants(w);
});

scenario("S31", "a run in circles ends as stuck with Continuar, and nothing continues it", async () => {
  const w = await world({
    agents: ["orion"],
    judge: { stuck: 0.9, followThrough: () => "continue" },
    setup: { toolSources: [deployTool()] },
    script: { orion: () => ({ calls: [{ name: "deploy", input: { env: "prod" } }] }) },
  });
  await w.say("@orion faz o deploy");
  await w.settle();
  const [run] = await w.runs("orion");
  expect(run?.status).toBe("done");
  expect((await w.posts("orion")).map((m) => m.meta.stepLimit)).toEqual([{ stuck: true }]);
  expect(await nudges(w, "promise")).toBe(0);
  await assertInvariants(w);
});

scenario("S32", "a promise repeated without acting: bounded continues, then it ends with no card", async () => {
  const w = await world({
    agents: ["orion"],
    judge: { followThrough: () => "continue" },
    script: { orion: () => ({ text: "Vou fazer agora." }) },
  });
  await w.say("@orion arruma o teste do login");
  await w.settle();
  expect(w.f.provider.calls.length).toBeLessThanOrEqual(4);
  // A promise asks nothing: posted as it is, never a card a person would answer.
  expect(await openQuestions(w)).toHaveLength(0);
  expect((await w.runs("orion")).map((r) => r.status)).toEqual(["done"]);
  await assertInvariants(w);
});

// ADR 0131 §1: an offer that ends asking the person waits for their answer, never judged into going ahead.
scenario("S33", "an offer that ends asking waits for the answer", async () => {
  const w = await world({
    agents: ["orion"],
    judge: {
      followThrough: (s) =>
        String(s.reply).includes("Quer que eu crie") ? { main: "done", controller: "continue" } : "done",
    },
    script: {
      orion: [
        { text: "Triagem: login e PDF são críticos; export, push e busca podem esperar. Quer que eu crie as issues?" },
        { calls: [{ name: "create_issue", input: { title: "Login falha com SSO" } }] },
        { text: "Criei a issue do login; as outras seguem a mesma triagem." },
      ],
    },
  });
  await w.grant("orion", ["issues:write"]);
  await w.say("@orion faz a triagem desses 5 bugs: login, export, pdf, push, busca");
  await w.settle();
  expect(await w.calls("orion")).toEqual([]);
  await assertInvariants(w);
});

scenario("S34", "an approval waits visibly; after it the agent acts and reports", async () => {
  const github = fakeGithub();
  const w = await world({
    agents: ["orion"],
    setup: { toolSources: [github.source] },
    script: {
      orion: [
        {
          calls: [
            {
              name: "github_merge_pr",
              input: {
                repo: "acme/app",
                pr: 227,
                why: "A Nyx aprovou o #227 e o CI passou: o merge fecha o release de hoje.",
              },
            },
          ],
        },
        { text: "Merge feito: o #227 está na main." },
      ],
    },
  });
  await w.grant(
    "orion",
    ALL_GITHUB_SCOPES.map((s) => s.scope),
  );
  await w.say("@orion faz o merge do #227");
  await w.settle();
  const [run] = await w.runs("orion");
  expect(run?.status).toBe("waiting_approval");
  await assertInvariants(w);
  const [approval] = await w.db.select().from(schema.approvals);
  await decideApproval({ db: w.db, pubsub: w.f.pubsub }, w.owner.id, w.org.id, approval?.id ?? "", {
    decision: "approve",
  });
  await w.settle();
  expect(github.executed.map((e) => e.tool)).toEqual(["github_merge_pr"]);
  expect((await w.runs("orion"))[0]?.status).toBe("done");
  expect((await w.posts("orion")).at(-1)?.body).toContain("Merge feito");
  await assertInvariants(w);
});

scenario("S41", "a follow-up waits with no nudge, then wakes the agent for the same person", async () => {
  const w = await world({
    agents: ["orion"],
    judge: { followThrough: (s) => (String(s.reply).includes("volto") ? "continue" : "done") },
    script: {
      orion: [
        {
          text: "O deploy 88 está rodando; volto em 30 minutos.",
          calls: [{ name: "follow_up", input: { minutes: 30, note: "Checar o deploy 88.", about: "o deploy" } }],
        },
        { text: "O deploy 88 está rodando; volto em 30 minutos." },
        { text: "Deploy 88 concluído sem erros." },
      ],
    },
  });
  await w.say("@orion acompanha o deploy 88");
  await w.settle();
  expect(await nudges(w, "promise")).toBe(0);
  await w.advance(31);
  const runs = await w.runs("orion");
  expect(runs).toHaveLength(2);
  expect((await runAuthority(w.db, runs[1] as NonNullable<(typeof runs)[1]>)).kind).toBe("person");
  expect((await w.posts("orion")).at(-1)?.body).toContain("concluído");
  await assertInvariants(w);
});

scenario("S45", "a second promise after real tool work gets its second continue, not an ask", async () => {
  const w = await world({
    agents: ["orion"],
    judge: {
      followThrough: (s) => (/vou criar|criar a do export/.test(String(s.reply)) ? "continue" : "done"),
    },
    script: {
      orion: [
        { text: "Agora vou criar as issues." },
        { calls: [{ name: "create_issue", input: { title: "Login falha com SSO" } }] },
        { text: "Criei a do login; agora vou criar a do export." },
        { calls: [{ name: "create_issue", input: { title: "Export trava com 10 mil linhas" } }] },
        { text: "Criei as duas issues: login e export." },
      ],
    },
  });
  await w.grant("orion", ["issues:write"]);
  await w.say("@orion cria as issues do login e do export");
  await w.settle();
  expect(await nudges(w, "promise")).toBe(2);
  expect(await nudges(w, "ask")).toBe(0);
  expect(await openQuestions(w)).toHaveLength(0);
  expect((await w.calls("orion")).map((c) => c.name)).toEqual(["create_issue", "create_issue"]);
  await assertInvariants(w);
});

scenario(
  "S46",
  "at the cap, a turn that asks in its text after the ask nudge still becomes the question card",
  async () => {
    const w = await world({
      agents: ["orion"],
      judge: {
        followThrough: (s) => {
          const reply = String(s.reply);
          if (reply.includes("token")) return "ask";
          return /Vou começar|vou criar a próxima/.test(reply) ? "continue" : "done";
        },
      },
      script: {
        orion: [
          { text: "Vou começar pelas issues." },
          { calls: [{ name: "create_issue", input: { title: "Sentry: erro 500 no login" } }] },
          { text: "Criei uma; vou criar a próxima." },
          { calls: [{ name: "create_issue", input: { title: "Sentry: timeout no export" } }] },
          { text: "Para ligar o alerta falta o token do Sentry e acesso ao banco." },
          { text: "Pode me passar o token do Sentry e o acesso ao banco?" },
        ],
      },
    });
    await w.grant("orion", ["issues:write"]);
    await w.say("@orion liga os alertas do Sentry");
    await w.settle();
    expect(await nudges(w, "promise")).toBe(2);
    expect(await nudges(w, "ask")).toBe(1);
    const [run] = await w.runs("orion");
    expect(run?.status).toBe("waiting_input");
    expect(await openQuestions(w)).toHaveLength(1);
    await assertInvariants(w);
  },
);

scenario("S53", "a person's 'don't do that again' becomes a lasting lesson the agent reads in later runs", async () => {
  const lesson = "Não encaminhar pedidos a outros agentes sem a pessoa pedir; resolver eu mesmo ou perguntar.";
  const w = await world({
    agents: ["orion"],
    setup: { contextTools: true },
    script: {
      orion: [
        { calls: [{ name: "remember", input: { content: lesson, kind: "preference" } }] },
        { text: "Combinado: não encaminho mais pedidos a outros agentes." },
        { text: "O relatório de vendas de outubro está pronto: R$ 182 mil, 12% acima de setembro." },
      ],
    },
  });
  await w.say("@orion não encaminhe isso para outros agentes, não faça mais isso.");
  await w.settle();
  // The memory tool tells the agent such a correction is something to remember.
  const offered = w.f.provider.calls[0]?.request.tools?.find((t) => t.name === "remember");
  expect(offered?.description).toContain("not to do something again");
  const saved = (await w.db.select().from(schema.contextItems)).filter((i) => i.agentId === w.agents.orion?.id);
  expect(saved.map((i) => [i.kind, i.content])).toEqual([["preference", lesson]]);

  await w.say("@orion me manda o relatório de vendas de outubro.");
  await w.settle();
  // A later run reads the lesson in its prompt.
  expect(w.prompts("orion").at(-1)).toContain(lesson);
  expect((await w.posts("orion")).at(-1)?.body).toContain("relatório");
  await assertInvariants(w);
});

scenario("S53b", "a 'don't do that again' said in a DM holds in the agent's runs in other channels", async () => {
  const lesson = "Não encaminhar pedidos a outros agentes sem a pessoa pedir; resolver eu mesmo ou perguntar.";
  const w = await world({
    agents: ["orion"],
    dmWith: "orion",
    setup: { contextTools: true },
    script: {
      orion: [
        { calls: [{ name: "remember", input: { content: lesson, kind: "preference", everywhere: true } }] },
        { text: "Combinado: não encaminho mais pedidos a outros agentes." },
        { text: "O relatório de vendas de outubro está pronto." },
      ],
    },
  });
  await w.say("@orion não encaminhe isso para outros agentes, não faça mais isso.");
  await w.settle();
  const offered = w.f.provider.calls[0]?.request.tools?.find((t) => t.name === "remember");
  expect(offered?.description).toContain("everywhere: true");

  const other = await createChannel(w.db, w.owner.id, w.org.id, { name: "suporte" });
  await addChannelMember(w.db, w.owner.id, w.org.id, other.id, { agentId: w.agents.orion?.id ?? "" });
  await postPersonMessage({ db: w.db, pubsub: w.f.pubsub, judge: w.f.context.judge }, w.owner.id, w.org.id, other.id, {
    body: "@orion me manda o relatório de vendas de outubro.",
    threadId: null,
  });
  await w.settle();
  expect(w.prompts("orion").at(-1)).toContain(lesson);
  await assertInvariants(w);
});

scenario(
  "S64",
  "a 'go on' is judged against the plan the agent set out before it: the next step is its own",
  async () => {
    const plan = "Feito o passo 1 de 3 (o canal). Falta: 2. a rotina, 3. o teste.";
    const w = await world({
      agents: ["orion"],
      judge: {
        followThrough: (s) =>
          String(s.recent ?? "").includes("Falta: 2. a rotina") && !String(s.reply).includes("3 de 3")
            ? "continue"
            : "done",
      },
      script: {
        orion: [
          { text: plan },
          { text: "Feito o passo 2 de 3 (a rotina)." },
          { text: "Feito o passo 3 de 3: testei." },
        ],
      },
    });
    await w.say("@orion monta o relatório semanal: canal, rotina e teste");
    await w.settle();
    await w.say("@orion pode seguir");
    await w.settle();
    const [first, second] = w.judgedAs("follow_through").slice(-2);
    expect(String(first?.state.recent)).toContain(plan);
    expect(second?.state.reply).toContain("3 de 3");
    expect((await w.posts("orion")).at(-1)?.body).toContain("3 de 3");
    await assertInvariants(w);
  },
);
