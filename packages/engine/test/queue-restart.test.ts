import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { createMemoryPubSub, createPostgresSearchResolver, noPlatformCredentials } from "@cyryx-orbit/adapters";
import { type Database, schema } from "@cyryx-orbit/db";
import { PROVIDER_IDS } from "@cyryx-orbit/providers";
import { createFakeProvider, type FakeProvider } from "@cyryx-orbit/providers/testing";
import { restoreQueue, snapshotQueue } from "../../db/test/restore-queue";
import {
  addChannelMember,
  answerNow,
  cancelRun,
  clearPlanLimits,
  createAgent,
  createContextToolSource,
  createFakeJudge,
  createFakeScheduleReader,
  createJobHandlers,
  createLocalKeyWrapper,
  createModelGateway,
  createToolGateway,
  drainLocalRuns,
  drainOutbox,
  listMessages,
  postPersonMessage,
  recoverStaleRuns,
  type ToolSource,
} from "../src";
import { monthStartUtc } from "../src/usage";
import { SECRET, setup } from "./fixtures";

type Turn = { id: string; card: string };
type Scope = { orgId: string; owner: string; channel: string; primary: string; other: string };
type RecordOfRestart = { scope: Scope; pending: Turn[]; interrupted: string; worker: string };
type Worker = {
  db: Database;
  pubsub: ReturnType<typeof createMemoryPubSub>;
  gateway: ReturnType<typeof createModelGateway>;
  handlers: ReturnType<typeof createJobHandlers>;
  provider: FakeProvider;
};
const budget = 100_000_000_000;
const worker = crypto.randomUUID();
const paused: Array<"waiting_input"> = ["waiting_input", "waiting_input", "waiting_input"];
const runs = (db: Database) => db.select().from(schema.agentRuns).orderBy(schema.agentRuns.createdAt);
const post = (w: Worker, s: Scope, body: string) =>
  postPersonMessage({ db: w.db, pubsub: w.pubsub }, s.owner, s.orgId, s.channel, { body });

function localTools(calls: { count: number; interrupted: string[] }, handBack: boolean): ToolSource {
  return {
    name: "queue_checkpoint",
    tools: async () => [
      {
        name: "checkpoint_task",
        description: "Finish one local step",
        scope: "",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        async execute() {
          calls.count++;
          // Only runs in this test process. The production shutdown path saves the completed step.
          if (handBack) calls.interrupted = await drainLocalRuns(0, { graceMs: 0 });
          return { content: "checkpoint complete" };
        },
      },
    ],
  };
}

const work = (n: number) => ({
  chunks: [],
  toolUses: [{ name: "search_context", input: { query: "pedido " + n } }],
});

async function parkThree(w: Worker, s: Scope, pass: string) {
  const pending: Turn[] = [];
  for (const topic of ["pedidos", "contatos", "endereços"]) {
    const ask = await post(w, s, "@deimos analisa " + topic + " " + pass);
    await drainOutbox(w.db, w.handlers);
    const run = (await runs(w.db)).find((r) => r.triggerMessageId === ask.id);
    if (!run) throw new Error("No run for " + topic);
    expect(run).toMatchObject({
      orgId: s.orgId,
      channelId: s.channel,
      agentId: s.primary,
      status: "waiting_input",
      transcript: { waitingForBrain: { code: "usage_pause", source: "budget" } },
    });
    const cards = (await listMessages(w.db, s.owner, s.orgId, s.channel)).filter((m) => {
      const card = m.meta.actionCard as { kind?: string; runId?: string; state?: string } | undefined;
      return card?.kind === "usage_paused" && card.runId === run.id && card.state === "paused";
    });
    expect(cards).toHaveLength(1);
    pending.push({ id: run.id, card: cards[0]!.id });
  }
  expect(new Set(pending.map((p) => p.id)).size).toBe(3);
  return pending;
}

async function states(db: Database, group: Turn[]) {
  const rows = await runs(db);
  return group.map((p) => rows.find((r) => r.id === p.id)?.status);
}

async function assertCheckpoint(db: Database, saved: RecordOfRestart) {
  const { scope: s, pending, interrupted } = saved;
  expect(await states(db, pending)).toEqual(paused);
  const rows = await runs(db);
  expect(rows).toHaveLength(4);
  expect(rows.find((r) => r.id === interrupted)).toMatchObject({
    status: "running",
    agentId: s.other,
    orgId: s.orgId,
    channelId: s.channel,
  });
  const jobs = (await db.select().from(schema.outbox)).filter(
    (job) => job.kind === "agent_run.execute" && (job.payload as { runId?: string }).runId === interrupted,
  );
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({ status: "pending", attempts: 0, lockedBy: null });
  expect(jobs[0]?.lastError).toContain("interrupted by a server shutdown");
}

async function beforeRestart() {
  let interrupt = false;
  const steps = { count: 0, interrupted: [] as string[] };
  const f = await setup({
    budgetNanoUsd: budget,
    contextTools: true,
    toolSources: [localTools(steps, true)],
    reply: (_request, n) => (interrupt ? { chunks: [], toolUses: [{ name: "checkpoint_task", input: {} }] } : work(n)),
  });
  try {
    const other = await createAgent(
      f.db,
      f.owner.id,
      f.org.id,
      { name: "Alya", handle: "alya", role: "Review", credentialId: f.credential.id },
      { model: "claude-sonnet-5-5" },
    );
    await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { agentId: other.id });
    const scope = { owner: f.owner.id, orgId: f.org.id, channel: f.general.id, primary: f.agent.id, other: other.id };
    await f.db
      .insert(schema.agentBudgetPeriods)
      .values({
        orgId: scope.orgId,
        agentId: scope.primary,
        periodStart: monthStartUtc(new Date()).toISOString().slice(0, 10),
        spentNanoUsd: (budget * 99) / 100,
      })
      .onConflictDoUpdate({
        target: [schema.agentBudgetPeriods.agentId, schema.agentBudgetPeriods.periodStart],
        set: { spentNanoUsd: (budget * 99) / 100 },
      });
    const pending = await parkThree(f, scope, "antes");
    interrupt = true;
    const ask = await post(f, scope, "@alya resposta rápida antes");
    // The other agent starts in the first batch, without resuming any of the three paused runs.
    await drainOutbox(f.db, f.handlers, { maxBatches: 1 });
    const otherRun = (await runs(f.db)).find((r) => r.triggerMessageId === ask.id);
    if (!otherRun) throw new Error("Missing independent run");
    expect(steps).toEqual({ count: 1, interrupted: [otherRun.id] });
    const saved = { scope, pending, interrupted: otherRun.id, worker };
    await assertCheckpoint(f.db, saved);
    const image = await snapshotQueue(f.db);
    console.info("B04 checkpoint", { worker, pid: process.pid, bytes: image.size, waiting: 3, handedBack: 1 });
    return { saved, image };
  } finally {
    await f.close();
    clearPlanLimits();
  }
}

async function finish(w: Worker, s: Scope, pending: Turn[]) {
  const deps = { db: w.db, pubsub: w.pubsub, gateway: w.gateway };
  const resume = (n: number) => answerNow(deps, s.owner, s.orgId, pending[n]!.card);
  expect(await states(w.db, pending)).toEqual(paused);
  await cancelRun(deps, s.owner, s.orgId, pending[1]!.id);
  expect(await states(w.db, pending)).toEqual(["waiting_input", "canceled", "waiting_input"]);
  expect(await resume(1)).toEqual({ runs: [] });
  for (const n of [0, 2]) {
    const calls = w.provider.calls.length;
    expect(await resume(n)).toEqual({ runs: [{ agentId: s.primary, runId: pending[n]!.id }] });
    expect(await resume(n)).toEqual({ runs: [] });
    await drainOutbox(w.db, w.handlers);
    expect(await states(w.db, pending)).toEqual(["done", "canceled", n === 0 ? "waiting_input" : "done"]);
    expect(await resume(n)).toEqual({ runs: [] });
    expect(w.provider.calls.length).toBe(calls + 1);
  }
  console.info("B04 ordered manual continuation", ["done", "canceled", "done"]);
}

async function afterRestart({ saved, image }: { saved: RecordOfRestart; image: Blob }) {
  const { db, close } = restoreQueue(image);
  try {
    const { scope: s, pending, interrupted } = saved;
    await assertCheckpoint(db, saved);
    const steps = { count: 0, interrupted: [] as string[] };
    let pause = false;
    const provider = createFakeProvider((_request, n) => (pause ? work(n) : { chunks: ["Concluído."] }));
    const pubsub = createMemoryPubSub();
    const gateway = createModelGateway({
      db,
      keyWrappers: [createLocalKeyWrapper(SECRET)],
      providers: Object.fromEntries(PROVIDER_IDS.map((id) => [id, provider])),
      platformCredentials: noPlatformCredentials,
    });
    const search = createPostgresSearchResolver(db);
    const context = {
      db,
      gateway,
      search,
      pubsub,
      summaryModel: "claude-haiku-5-5",
      reflect: { everyMessages: 1000, idleMinutes: 120, maxPerThread: 5 },
      judge: createFakeJudge(),
      schedules: createFakeScheduleReader({}),
    };
    const tools = createToolGateway({ sources: [localTools(steps, false), createContextToolSource(context)] });
    const handlers = createJobHandlers({
      db,
      gateway,
      pubsub,
      context,
      search,
      tools,
      maxHops: 100,
      maxOutputTokens: 1000,
      contextMessages: 30,
      toolsOnDemand: false,
      workAutoAfterMs: 86_400_000,
      workAutoAfterCalls: 100_000,
      workTickMs: 60_000,
    });
    const w = { db, gateway, pubsub, handlers, provider };
    // The pending checkpoint already has a live job. Startup must not duplicate it.
    expect(await recoverStaleRuns({ db, pubsub })).toEqual({ resumed: [], failed: [], requeued: [] });
    await drainOutbox(db, handlers);
    expect((await runs(db)).find((r) => r.id === interrupted)?.status).toBe("done");
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.request.messages.at(-1)).toMatchObject({
      role: "user",
      content: [expect.objectContaining({ type: "tool_result", content: "checkpoint complete" })],
    });
    expect(steps.count).toBe(0);
    console.info("B04 restored", { worker, pid: process.pid, previous: saved.worker, replayedTools: steps.count });
    await finish(w, s, pending);

    // Exercise the entire sequence again after reboot, in the same conversation.
    pause = true;
    const again = await parkThree(w, s, "depois");
    pause = false;
    const next = await post(w, s, "@alya resposta rápida depois");
    await drainOutbox(db, handlers, { maxBatches: 1 });
    expect((await runs(db)).find((r) => r.triggerMessageId === next.id)).toMatchObject({
      status: "done",
      agentId: s.other,
      channelId: s.channel,
    });
    await finish(w, s, again);
    await drainOutbox(db, handlers);
    expect(await states(db, pending)).toEqual(["done", "canceled", "done"]);
    expect(await states(db, again)).toEqual(["done", "canceled", "done"]);
    expect(await runs(db)).toHaveLength(8);
    expect(steps.count).toBe(0);
  } finally {
    await close();
    clearPlanLimits();
  }
}

test("B04 paused conversation survives a worker restart with an active independent job", async () => {
  if (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL) throw new Error("PGlite only");
  const phase = process.env.ORBIT_B04_PHASE;
  const dir = process.env.ORBIT_B04_STATE;
  if (!phase && !dir) {
    // Ordinary suite: restart DB and workers in this process. Separate QA invocations also restart Bun.
    await afterRestart(await beforeRestart());
    return;
  }
  if (!dir || !isAbsolute(dir)) throw new Error("An absolute isolated state directory is required");
  const file = join(dir, "pglite.tar");
  const meta = join(dir, "queue.json");
  if (phase === "before") {
    mkdirSync(dir);
    const { saved, image } = await beforeRestart();
    writeFileSync(file, new Uint8Array(await image.arrayBuffer()), { flag: "wx" });
    writeFileSync(meta, JSON.stringify(saved), { flag: "wx" });
  } else if (phase === "after") {
    const saved: RecordOfRestart = JSON.parse(readFileSync(meta, "utf8"));
    expect(saved.worker).not.toBe(worker);
    await afterRestart({ saved, image: new Blob([readFileSync(file)]) });
  } else {
    throw new Error("ORBIT_B04_PHASE must be before or after");
  }
}, 180_000);
