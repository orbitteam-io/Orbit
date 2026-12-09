import { afterEach, expect, test } from "bun:test";
import { MACHINE_PROTOCOL_VERSION } from "@cyryx-orbit/adapters";
import { eq, schema } from "@cyryx-orbit/db";
import {
  type Brain,
  type BrainEvent,
  type BrainTurn,
  clearPlanLimits,
  createJobHandlers,
  drainOutbox,
  listMessages,
  type MachineStatus,
  postPersonMessage,
  STAND_IN_LINE,
} from "../src";
import { otherPlanKinds } from "../src/ai-accounts/other-plan";
import { type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";

/*
 * ADR 0041 addendum of 2026-12-09: an agent whose plan is at its limit, with no other account of its kind left, goes on
 * with the other CLI's sign-in on the same computer (Claude Code ↔ Codex), and one line under its reply says so.
 */

let f: Fixture | undefined;
afterEach(async () => {
  clearPlanLimits();
  await f?.close();
  f = undefined;
});

const CLAUDE = "0193eeee-0000-4000-8000-00000000c001";
const CLAUDE2 = "0193eeee-0000-4000-8000-00000000c002";
const CHATGPT = "0193eeee-0000-4000-8000-00000000d001";

const statusOf = (id: string): MachineStatus => ({
  id,
  orgId: "org",
  name: "MacBook",
  online: true,
  execAllowed: true,
  os: "darwin",
  protocol: MACHINE_PROTOCOL_VERSION,
  executors: {
    claude: { version: "2.1.318", loggedIn: true },
    codex: { version: "0.200.0", loggedIn: true },
    detectedAt: new Date().toISOString(),
  },
});

const reading = (used: number) => ({
  windows: [{ kind: "five_hour", usedPercent: used, resetsAt: new Date(Date.now() + 3600_000).toISOString() }],
  source: "turn",
  at: new Date().toISOString(),
});

async function world(over: Partial<typeof schema.agents.$inferInsert> = {}) {
  const fx = await setup();
  f = fx;
  const { machineId } = await pairMachine({ db: fx.db, pubsub: fx.pubsub, publicUrl: "https://orbitteam.io" }, fx.owner.id, fx.org.id, {
    name: "MacBook",
    hostname: "mac",
    os: "darwin",
    arch: "arm64",
    version: "0.8.0",
    protocol: MACHINE_PROTOCOL_VERSION,
    workspace: "/Users/w/orbit",
    exec: true,
  });
  const account = (id: string, kind: string, label: string, used: number | null, more = {}) =>
    fx.db.insert(schema.machineAccounts).values({
      id,
      orgId: fx.org.id,
      machineId,
      kind,
      label,
      status: "active",
      createdBy: fx.owner.id,
      shared: true,
      ...(used === null ? {} : { usage: reading(used) as never }),
      ...more,
    });
  await account(CLAUDE, "claude_code", "Claude Team", 100);
  await fx.db
    .update(schema.agents)
    .set({ machineId, brain: "claude_code", brainModel: "sonnet", brainAccountId: CLAUDE, ...over })
    .where(eq(schema.agents.id, fx.agent.id));
  return { fx, machineId, account };
}

function brainOf(kind: "claude_code" | "codex", seen: BrainTurn[]): Brain {
  const events: BrainEvent[] = [
    { type: "usage", input: 100, output: 10, source: "plan", model: kind === "codex" ? "gpt-5" : "sonnet" },
    { type: "done", text: `from ${kind}` },
  ];
  return {
    kind,
    async *run(turn) {
      seen.push({ ...turn, system: "", messages: [] });
      yield* events;
    },
  };
}

const run = async (fx: Fixture) => {
  const claude: BrainTurn[] = [];
  const codex: BrainTurn[] = [];
  const handlers = createJobHandlers({
    ...fx.jobDeps,
    brains: { claude_code: () => brainOf("claude_code", claude), codex: () => brainOf("codex", codex) },
    machines: { status: async (id) => statusOf(id) },
    planLimitGraceMs: 50,
  });
  await postPersonMessage({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, fx.general.id, {
    body: "@deimos oi",
  });
  await drainOutbox(fx.db, handlers);
  const said = await listMessages(fx.db, fx.owner.id, fx.org.id, fx.general.id);
  return { claude, codex, said };
};

test("the other kinds a plan goes on with: the other CLI's sign-in, never its own", () => {
  expect(otherPlanKinds("claude_code")).toEqual(["codex"]);
  expect(otherPlanKinds("codex")).toEqual(["claude_code"]);
});

test("Claude at its limit, ChatGPT with room on the same computer: Codex answers and one line says the switch", async () => {
  const { fx, account } = await world();
  await account(CHATGPT, "codex", "ChatGPT Plus", 20);
  const { claude, codex, said } = await run(fx);
  expect(claude).toHaveLength(0);
  expect(codex.map((t) => t.account?.id)).toEqual([CHATGPT]);
  expect(said.some((m) => m.body === "from codex")).toBe(true);
  const lines = said.filter((m) => m.meta.bodyCode === STAND_IN_LINE);
  expect(lines.map((m) => m.body)).toEqual(["Answered with ChatGPT Plus: Claude Team reached its limit."]);
  // The switch belongs to the run: the agent keeps its own plan.
  const [agent] = await fx.db.select().from(schema.agents).where(eq(schema.agents.id, fx.agent.id));
  expect(agent).toMatchObject({ brain: "claude_code", brainAccountId: CLAUDE });
});

test("another Claude account with room goes first: no switch of plan", async () => {
  const { fx, account } = await world();
  await account(CLAUDE2, "claude_code", "Claude Max", 10);
  await account(CHATGPT, "codex", "ChatGPT Plus", 20);
  const { claude, codex, said } = await run(fx);
  expect(codex).toHaveLength(0);
  expect(claude.map((t) => t.account?.id)).toEqual([CLAUDE2]);
  expect(said.filter((m) => m.meta.bodyCode === STAND_IN_LINE)).toHaveLength(0);
});

test("a pinned agent, or the other plan at its limit too: no switch, the run waits", async () => {
  const { fx, account } = await world({ brainAccountPinned: true });
  await account(CHATGPT, "codex", "ChatGPT Plus", 20);
  const pinned = await run(fx);
  expect(pinned.codex).toHaveLength(0);
  const [r] = await fx.db.select().from(schema.agentRuns);
  expect(r?.status).toBe("waiting_input");
});

test("the other plan at its limit too, or kept to one agent: the run waits for its own", async () => {
  const { fx, account } = await world();
  await account(CHATGPT, "codex", "ChatGPT Plus", 100);
  const full = await run(fx);
  expect(full.codex).toHaveLength(0);
  const [r] = await fx.db.select().from(schema.agentRuns);
  expect(r?.status).toBe("waiting_input");
});

test("an account made for one agent alone never takes another agent's run", async () => {
  const { fx, account } = await world();
  await account(CHATGPT, "codex", "ChatGPT Plus", 20, { shared: false });
  const { codex } = await run(fx);
  expect(codex).toHaveLength(0);
});
