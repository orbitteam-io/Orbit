import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import {
  createAgent,
  createAgentRuns,
  insertMessage,
  RouterChainEnd,
  type RouterStrategy,
  type RoutingResult,
  routeMessage,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

// The rules that read who a person is talking with from the conversation itself: whom their previous message went
// to, who answered it, and what came in between. Each test builds one conversation in `general` and routes the
// person's newest message.

let f: Fixture;
afterEach(() => f?.close());

const policy = { minScore: 0.5, maxAgents: 2, maxHops: 3 };
const ago = (ms: number) => new Date(Date.now() - ms);
const MIN = 60_000;

async function world(agentNames: string[], withWalter = true, rightHand = false) {
  f = await setup({ rightHand });
  // The workspace's own agent stays quiet unless named: the tests choose who answers here.
  await f.db
    .update(schema.channelMembers)
    .set({ autoReply: false })
    .where(eq(schema.channelMembers.agentId, f.agent.id));
  const agents: Record<string, string> = {};
  for (const name of agentNames) {
    const a = await createAgent(
      f.db,
      f.owner.id,
      f.org.id,
      { name, handle: name.toLowerCase() },
      { model: "claude-sonnet-5-5" },
    );
    await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: f.general.id, agentId: a.id });
    agents[name.toLowerCase()] = a.id;
  }
  const walter = await addMember(f.db, f.org.id, "member", "Walter");
  if (withWalter) {
    await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: f.general.id, userId: walter.id });
  }
  return { agents, walter };
}

const byPerson = (userId: string, body: string, msAgo: number) =>
  insertMessage(f.db, {
    orgId: f.org.id,
    channelId: f.general.id,
    author: { type: "person", userId },
    body,
    createdAt: ago(msAgo),
  });
const byAgent = (agentId: string, body: string, msAgo: number) =>
  insertMessage(f.db, {
    orgId: f.org.id,
    channelId: f.general.id,
    author: { type: "agent", agentId, runId: null, hop: 0, stretchId: null },
    body,
    createdAt: ago(msAgo),
  });

const answering = (result: RoutingResult | Error): RouterStrategy => ({
  name: "fake",
  async decide() {
    if (result instanceof Error) throw result;
    return result;
  },
});

async function route(body: string, strategy: RouterStrategy) {
  const message = await byPerson(f.owner.id, body, 0);
  const routed = await routeMessage({ db: f.db, strategy, policy }, { orgId: f.org.id, messageId: message.id });
  const [decision] = await f.db
    .select()
    .from(schema.routingDecisions)
    .where(eq(schema.routingDecisions.messageId, message.id));
  return { routed, decision };
}

test("with no step to read it, a follow-up goes to the first agent that answered a message naming two", async () => {
  const { agents } = await world(["Alya", "Tycho", "Lyra"]);
  await byPerson(f.owner.id, "@alya e @tycho, vejam isso", 3 * MIN);
  await byAgent(agents.lyra as string, "Eu vejo.", 2 * MIN);
  await byAgent(agents.alya as string, "Eu também.", MIN);
  const { decision } = await route("e agora?", answering(new RouterChainEnd(["gyro: down"])));
  expect(decision?.strategy).toBe("rule:follow_up");
  expect(decision?.selectedAgentIds).toEqual([agents.lyra as string]);
});

test("with one agent here, another person's line in between leaves the default pick as the best placed one", async () => {
  const { agents, walter } = await world(["Alya"]);
  await byPerson(f.owner.id, "qual o status do deploy?", 8 * MIN);
  await byAgent(agents.alya as string, "Subiu ontem.", 7.5 * MIN);
  await byPerson(walter.id, "oi pessoal, cheguei agora", 6 * MIN);
  const { decision } = await route(
    "pessoal, alguém sabe me dizer como ficou o deploy de ontem à noite no servidor novo?",
    answering({ agents: [], needsAgent: 0.3 }),
  );
  expect(decision?.selectedAgentIds).toEqual([agents.alya as string]);
  expect(decision?.reason).toBe("default; best");
});

test("a thanks after another person spoke in between is no thanks to the agent", async () => {
  const { agents, walter } = await world(["Alya", "Tycho"]);
  await byPerson(f.owner.id, "@alya pode ver o relatório?", 8 * MIN);
  await byPerson(walter.id, "eu também quero ver", 7 * MIN);
  await byAgent(agents.alya as string, "Feito.", 6 * MIN);
  const { routed } = await route(
    "valeu",
    answering({ agents: [], needsAgent: 0, social: { react: true, emoji: "🙏" } }),
  );
  expect(routed.selected).toEqual([]);
  expect(routed.reacted).toBeUndefined();
});

test("an undecided message an agent answered is a talk with that agent", async () => {
  const { agents } = await world(["Alya", "Tycho"]);
  await byPerson(f.owner.id, "pode ver o PR?", 5 * MIN);
  await byAgent(agents.tycho as string, "Vi, está ok.", 4 * MIN);
  const { decision } = await route(
    "pode também revisar a descrição do outro PR que abri ontem à tarde, por favor",
    answering({
      agents: [
        { agentId: agents.alya as string, score: 0.7 },
        { agentId: agents.tycho as string, score: 0.6 },
      ],
      needsAgent: 0.9,
    }),
  );
  expect(decision?.selectedAgentIds).toEqual([agents.tycho as string]);
  expect(decision?.reason).toBe("follow-up; last talked to");
});

test("a message given to an agent still at work on it is a talk with that agent", async () => {
  const { agents } = await world(["Alya", "Tycho"]);
  const asked = await byPerson(f.owner.id, "pode ver o PR do login", 3 * MIN);
  await f.db.insert(schema.routingDecisions).values({
    orgId: f.org.id,
    channelId: f.general.id,
    messageId: asked.id,
    strategy: "gyro",
    candidates: [],
    selectedAgentIds: [agents.tycho as string],
  });
  await createAgentRuns(f.db, asked, [agents.tycho as string], "router");
  const { decision } = await route(
    "pode também revisar a descrição do outro PR que abri ontem à tarde, por favor",
    answering({
      agents: [
        { agentId: agents.alya as string, score: 0.7 },
        { agentId: agents.tycho as string, score: 0.6 },
      ],
      needsAgent: 0.9,
    }),
  );
  expect(decision?.selectedAgentIds).toEqual([agents.tycho as string]);
  expect(decision?.reason).toBe("follow-up; last talked to");
});

test("the step's own pick of the lead, in a follow-up of a talk with it, is no lead's turn", async () => {
  const { agents } = await world(["Alya", "Tycho"]);
  await f.db
    .update(schema.channels)
    .set({ leadAgentId: agents.alya as string })
    .where(eq(schema.channels.id, f.general.id));
  await byPerson(f.owner.id, "qual o status do relatório?", 2 * MIN);
  await byAgent(agents.alya as string, "Quase pronto.", MIN);
  const { decision } = await route(
    "e agora?",
    answering({
      agents: [
        { agentId: agents.alya as string, score: 0.9 },
        { agentId: agents.tycho as string, score: 0.1 },
      ],
      needsAgent: 0.9,
    }),
  );
  expect(decision?.selectedAgentIds).toEqual([agents.alya as string]);
  expect(decision?.reason).toBe("follow-up");
});

test("a short follow-up with the channel's one agent goes to the right hand when the step clearly picks it", async () => {
  const { agents } = await world(["Alya"], true, true);
  const [rightHand] = await f.db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(eq(schema.agents.builtin, "right_hand"));
  expect(rightHand).toBeDefined();
  await byPerson(f.owner.id, "qual o status do relatório?", 2 * MIN);
  await byAgent(agents.alya as string, "Quase pronto.", MIN);
  const { decision } = await route(
    "e agora?",
    answering({
      agents: [
        { agentId: rightHand?.id as string, score: 0.95 },
        { agentId: agents.alya as string, score: 0 },
      ],
      needsAgent: 0.9,
    }),
  );
  expect(decision?.selectedAgentIds).toEqual([rightHand?.id as string]);
});

test("a thanks that names two agents together is for neither one alone", async () => {
  await world(["Alya", "Tycho"]);
  const { routed } = await route(
    "valeu alya e tycho",
    answering({ agents: [], needsAgent: 0, social: { react: true, emoji: "🙏" } }),
  );
  expect(routed.selected).toEqual([]);
  expect(routed.reacted).toBeUndefined();
});

test("when no step can read it, the agent the person talks with gets it as a run it may pass", async () => {
  const { agents, walter } = await world(["Alya", "Tycho"]);
  await byPerson(walter.id, "alguém viu o deploy?", 3 * MIN);
  await byAgent(agents.tycho as string, "Subiu às 10h.", 2 * MIN);
  const { decision } = await route("e o banco de dados, também subiu?", answering(new RouterChainEnd(["gyro: down"])));
  expect(decision?.selectedAgentIds).toEqual([agents.tycho as string]);
  expect(decision?.reason).toBe("default; talking to");
});

test("an agent's message brings in one more agent at most, however many fit", async () => {
  const { agents } = await world(["Alya", "Tycho", "Lyra"]);
  const asked = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId: f.general.id,
    author: { type: "agent", agentId: agents.alya as string, runId: null, hop: 0, stretchId: null },
    body: "Feito. Alguém pode revisar?",
  });
  const routed = await routeMessage(
    {
      db: f.db,
      policy,
      strategy: answering({
        agents: [
          { agentId: agents.tycho as string, score: 0.95 },
          { agentId: agents.lyra as string, score: 0.9 },
        ],
        needsAgent: 0.95,
        forEveryone: 0.95,
      }),
    },
    { orgId: f.org.id, messageId: asked.id },
  );
  expect(routed.selected).toEqual([agents.tycho as string]);
});

test("an agent's reaction to a person's message from long ago doesn't hold back today's", async () => {
  const { agents } = await world(["Alya", "Tycho"]);
  const old = await byPerson(f.owner.id, "obrigado pelo resumo", 13 * 60 * MIN);
  await f.db
    .insert(schema.messageReactions)
    .values({ orgId: f.org.id, messageId: old.id, agentId: agents.alya as string, reaction: "🙏" });
  const { routed } = await route(
    "bom dia alya",
    answering({ agents: [], needsAgent: 0, social: { react: true, emoji: "👋" } }),
  );
  expect(routed.reacted?.agentId).toBe(agents.alya);
});
