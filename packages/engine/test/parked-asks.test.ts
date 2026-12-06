import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { MACHINE_PROTOCOL_VERSION } from "@cyryx-orbit/adapters";
import { eq, schema } from "@cyryx-orbit/db";
import type { ModelRequest } from "@cyryx-orbit/providers";
import {
  addChannelMember,
  type Brain,
  type BrainEvent,
  type BrainTurn,
  checkParkedRun,
  clearPlanLimits,
  continueRun,
  createAgent,
  createJobHandlers,
  createPassToolSource,
  createReleaseAsksToolSource,
  drainOutbox,
  getMessage,
  insertMessage,
  type Judge,
  loadReplyPolicy,
  type MachineStatus,
  parkedOnBlock,
  postPersonMessage,
  RESUME_AFTER_MS,
  receiptsFor,
  type ToolContext,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";

/**
 * Asks a waiting run holds (ADR 0136): handled meanwhile, they are let go early, by the check or by the agent that
 * handled them, and the agent's own requests whose need was met here are withdrawn quietly.
 */

let f: Fixture;
afterEach(() => {
  setSystemTime();
  clearPlanLimits();
  const fx: Fixture | undefined = f;
  f = undefined as unknown as Fixture;
  return fx?.close();
});

const RUNNER = {
  hostname: "mac",
  os: "darwin" as const,
  arch: "arm64",
  version: "0.8.0",
  protocol: MACHINE_PROTOCOL_VERSION,
  workspace: "/Users/w/orbit",
};

const statusOf = (machineId: string): MachineStatus => ({
  id: machineId,
  orgId: "org",
  name: "MacBook",
  online: true,
  execAllowed: true,
  os: "darwin",
  protocol: 8,
  executors: { claude: { version: "2.1.300", loggedIn: true }, detectedAt: new Date().toISOString() },
});

async function computerAgent(fx: Fixture) {
  const deps = { db: fx.db, pubsub: fx.pubsub, publicUrl: "https://orbitteam.io" };
  const paired = await pairMachine(deps, fx.owner.id, fx.org.id, { name: "MacBook", ...RUNNER, exec: true });
  await fx.db
    .update(schema.agents)
    .set({ machineId: paired.machineId, brain: "claude_code" })
    .where(eq(schema.agents.id, fx.agent.id));
  return paired.machineId;
}

function scripted(script: (n: number) => BrainEvent[]) {
  const seen: BrainTurn[] = [];
  const brain: Brain = {
    kind: "claude_code",
    async *run(turn) {
      const n = seen.length;
      seen.push({ ...turn, system: "", messages: [] });
      yield* script(n);
    },
  };
  return { brain, seen };
}

const later = (ms: number) => new Date(Date.now() + ms);
const runsOf = (fx: Fixture, agentId: string) =>
  fx.db
    .select()
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.agentId, agentId))
    .orderBy(schema.agentRuns.createdAt);
const closedNotes = async (fx: Fixture) =>
  (await fx.db.select().from(schema.messages)).filter((m) => m.meta.bodyCode === "catch_up_closed");

/** A check that judges each asker by name: `[status, who credited]`, sure at 0.95. */
const byAsker =
  (verdicts: Record<string, [status: "solved" | "not_needed" | "needs_agent", who: string | null]>) =>
  (kind: string, id: string, state: Record<string, unknown>) => {
    if (kind !== "catch_up_triage") return undefined;
    const askers = state.askers as Record<string, { name: string }>;
    const [status, who] = verdicts[askers[id.slice(id.indexOf("_") + 1)]?.name ?? ""] ?? ["needs_agent", null];
    if (id.startsWith("status_")) {
      const probabilities = { needs_agent: 0.025, solved: 0.025, not_needed: 0.025, [status]: 0.95 };
      return { choice: status, probabilities };
    }
    const people = state.participants as Record<string, { name: string }>;
    const key = Object.entries(people).find(([, p]) => p.name === who)?.[0] ?? "nobody";
    return { choice: key, probabilities: { [key]: 0.95 } };
  };

/** A message as stored (receipts and blocks read its meta and mentions). */
const stored = async (fx: Fixture, id: string) => {
  const m = await getMessage(fx.db, fx.org.id, id);
  if (!m) throw new Error("no such message");
  return m;
};

const judgeCalls = (fx: Fixture, kind: string) =>
  (fx.jobDeps.context.judge as unknown as { calls: { kind: string; state: Record<string, unknown> }[] }).calls.filter(
    (c) => c.kind === kind,
  );

/**
 * Bianca asks @deimos, whose plan is out, and Cosmo's ask joins that waiting run; Alya, another agent, is in the channel.
 * `verdicts`: how the check judges each asker.
 */
async function twoAskers(verdicts: Parameters<typeof byAsker>[0]) {
  f = await setup({ judge: byAsker(verdicts) });
  await computerAgent(f);
  const { brain, seen } = scripted((n) =>
    n === 0
      ? [
          { type: "limit", resetsAt: later(3600_000).toISOString() },
          { type: "error", code: "plan_limit", message: "You've hit your session limit", worked: false },
        ]
      : [{ type: "done", text: "Saiu às 14h." }],
  );
  const handlers = createJobHandlers({
    ...f.jobDeps,
    brains: { claude_code: () => brain },
    machines: { status: async (id) => statusOf(id) },
    planLimitGraceMs: 50,
  });
  const deps = { db: f.db, pubsub: f.pubsub };
  const bianca = await addMember(f.db, f.org.id, "member", "bianca");
  const cosmo = await addMember(f.db, f.org.id, "member", "cosmo");
  for (const u of [bianca, cosmo]) await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: u.id });
  const alya = await createAgent(
    f.db,
    f.owner.id,
    f.org.id,
    { name: "Alya", handle: "alya" },
    { model: "claude-sonnet-5-5" },
  );
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { agentId: alya.id });
  const asked = await postPersonMessage(deps, bianca.id, f.org.id, f.general.id, { body: "@deimos o deploy saiu?" });
  await drainOutbox(f.db, handlers);
  const second = await postPersonMessage(deps, cosmo.id, f.org.id, f.general.id, {
    body: "@deimos cria a tarefa do rollback",
  });
  await drainOutbox(f.db, handlers);
  /** Alya's reply in the thread under `root`, as another agent answering there. */
  const alyaReplies = (root: string, body: string) =>
    insertMessage(f.db, {
      orgId: f.org.id,
      channelId: f.general.id,
      threadId: root,
      author: { type: "agent", agentId: alya.id, runId: null, hop: 1, stretchId: null },
      body,
    });
  return { handlers, seen, deps, bianca, cosmo, alya, asked, second, alyaReplies };
}

test("a reply in the thread under an ask that joined a run waiting on the plan closes that ask early: its receipt goes, the other asker waits, and the catch-up doesn't redo it", async () => {
  const { handlers, seen, deps, bianca, cosmo, alya, asked, second, alyaReplies } = await twoAskers({
    cosmo: ["solved", "Alya"],
    bianca: ["needs_agent", null],
  });
  const [waiting] = await runsOf(f, f.agent.id);
  expect(waiting?.status).toBe("waiting_input");
  expect(waiting?.pendingMessageIds).toEqual([second.id]);
  expect((await receiptsFor(f.db, f.org.id, [await stored(f, second.id)])).get(second.id)?.handled).toEqual([
    expect.objectContaining({ agentId: f.agent.id, status: "waiting_input", usage: "plan" }),
  ]);

  // Another agent takes care of it in the thread under that ask.
  await alyaReplies(second.id, "Criei a tarefa #12 do rollback.");
  await drainOutbox(f.db, handlers, { now: later(2 * 60_000) });

  // The check read that reply as one under cosmo's ask.
  const [call] = judgeCalls(f, "catch_up_triage");
  expect(call?.state.since_pause).toEqual([
    expect.objectContaining({ from: "Alya", kind: "agent", in_thread_of: "a2" }),
  ]);
  const [still, skipped] = await runsOf(f, f.agent.id);
  // The run still waits for bianca, without cosmo's ask; that one went to a run of its own, closed.
  expect(still?.status).toBe("waiting_input");
  expect(still?.pendingMessageIds).toEqual([]);
  expect(skipped).toMatchObject({ status: "done", triggerMessageId: second.id });
  expect((skipped?.transcript as { catchUpTriage?: unknown } | undefined)?.catchUpTriage).toMatchObject({
    outcome: "closed",
    askers: [expect.objectContaining({ userId: cosmo.id, reason: "solved" })],
  });
  const receipts = await receiptsFor(f.db, f.org.id, [await stored(f, asked.id), await stored(f, second.id)]);
  expect(receipts.get(second.id)?.handled).toEqual([
    expect.objectContaining({ agentId: f.agent.id, runId: skipped?.id, status: "done", passed: true }),
  ]);
  expect(receipts.get(asked.id)?.handled).toEqual([
    expect.objectContaining({ agentId: f.agent.id, status: "waiting_input", usage: "plan" }),
  ]);
  const [note] = await closedNotes(f);
  expect(note?.meta.usageWait).toMatchObject({
    runId: skipped?.id,
    ended: true,
    closed: { reason: "solved", who: { name: "Alya", agentId: alya.id }, askers: [cosmo.id] },
  });
  const notices = await f.db
    .select()
    .from(schema.notifications)
    .where(eq(schema.notifications.kind, "catch_up_closed_asker"));
  expect(notices.map((n) => n.userId)).toEqual([cosmo.id]);

  // The plan back two days later: it answers bianca only, told cosmo's ask is no longer its own.
  const t = still?.transcript as { usageWait: { since: number } };
  t.usageWait.since = Date.now() - 2 * 24 * 3600_000;
  await f.db
    .update(schema.agentRuns)
    .set({ transcript: t as never })
    .where(eq(schema.agentRuns.id, still?.id ?? ""));
  clearPlanLimits();
  await drainOutbox(f.db, handlers, { now: later(3600_000 + RESUME_AFTER_MS + 1000) });
  expect(seen).toHaveLength(2);
  const prompt = String(seen[1]?.trigger);
  expect(prompt).toContain("# Catching up");
  expect(prompt).toContain("cosmo's ask was handled meanwhile by Alya: it isn't yours to answer anymore.");
  expect(prompt).not.toContain("cria a tarefa do rollback");
  expect((await runsOf(f, f.agent.id)).map((r) => r.status)).toEqual(["done", "done"]);
  // Responder mesmo assim stays cosmo's on the skipped ask.
  await expect(continueRun(deps, bianca.id, f.org.id, skipped?.id ?? "")).rejects.toThrow();
});

test("the trigger's own asker handled while another still waits: the run ends with its note closed, and the rest gets a run of its own", async () => {
  const { handlers, seen, bianca, alya, asked, second, alyaReplies } = await twoAskers({
    bianca: ["solved", "Alya"],
    cosmo: ["needs_agent", null],
  });
  await alyaReplies(asked.id, "Saiu às 14h, está em produção.");
  await drainOutbox(f.db, handlers, { now: later(2 * 60_000) });
  const [closed, rehomed, ...more] = await runsOf(f, f.agent.id);
  expect(more).toEqual([]);
  expect(closed?.status).toBe("done");
  expect((closed?.transcript as { catchUpTriage?: unknown } | undefined)?.catchUpTriage).toMatchObject({
    outcome: "closed",
    askers: [expect.objectContaining({ userId: bianca.id })],
  });
  // Its own note says why, offering Responder mesmo assim to bianca.
  const [note] = (await f.db.select().from(schema.messages)).filter(
    (m) => (m.meta.usageWait as { runId?: string } | undefined)?.runId === closed?.id,
  );
  expect(note?.meta.usageWait).toMatchObject({ closed: { reason: "solved", who: { name: "Alya", agentId: alya.id } } });
  // Cosmo's ask isn't dropped: it waits on the plan in a run of its own, nothing answered yet.
  expect(rehomed).toMatchObject({ triggerMessageId: second.id, status: "waiting_input" });
  expect(seen).toHaveLength(1);
  const notices = await f.db
    .select()
    .from(schema.notifications)
    .where(eq(schema.notifications.kind, "catch_up_closed_asker"));
  expect(notices.map((n) => n.userId)).toEqual([bianca.id]);
});

test("the trigger's asker let go with a follow-up of theirs that joined the run: neither receipt says it still waits", async () => {
  const { handlers, deps, bianca, asked, alyaReplies } = await twoAskers({
    bianca: ["solved", "Alya"],
    cosmo: ["needs_agent", null],
  });
  const more = await postPersonMessage(deps, bianca.id, f.org.id, f.general.id, { body: "@deimos e o changelog?" });
  await drainOutbox(f.db, handlers, { now: later(1000) });
  const [waiting] = await runsOf(f, f.agent.id);
  expect(waiting?.pendingMessageIds).toContain(more.id);
  const events = f.listen(f.general.id);
  await alyaReplies(asked.id, "Saiu às 14h, e o changelog também.");
  await drainOutbox(f.db, handlers, { now: later(2 * 60_000) });
  expect((await runsOf(f, f.agent.id))[0]?.status).toBe("done");
  const handled = events.flatMap((e) =>
    e.type === "message.handled" && e.agentId === f.agent.id && e.runId === waiting?.id ? [e.messageId] : [],
  );
  expect(handled).toEqual(expect.arrayContaining([asked.id, more.id]));
});

describe("a run that owes its first asker an answer still checks whoever joined it after", () => {
  /** The waiting run promised bianca an answer (`answerOwed`); cosmo's ask joined later and Alya handled it in its thread. */
  async function owing() {
    const set = await twoAskers({ bianca: ["solved", "Alya"], cosmo: ["solved", "Alya"] });
    const [waiting] = await runsOf(f, f.agent.id);
    if (!waiting) throw new Error("no waiting run");
    const t = { ...(waiting.transcript as Record<string, unknown>), answerOwed: true };
    await f.db
      .update(schema.agentRuns)
      .set({ transcript: t as never })
      .where(eq(schema.agentRuns.id, waiting.id));
    await set.alyaReplies(set.second.id, "Criei a tarefa #12 do rollback.");
    // Routed, its early check scheduled a minute later.
    await drainOutbox(f.db, set.handlers, { now: later(1000) });
    return { ...set, waiting };
  }

  test("early: cosmo's ask goes, bianca's stays although the check judged it handled too", async () => {
    const { handlers, bianca, second, waiting } = await owing();
    await drainOutbox(f.db, handlers, { now: later(2 * 60_000) });
    const [still, skipped] = await runsOf(f, f.agent.id);
    expect(still?.id).toBe(waiting.id);
    expect(still?.status).toBe("waiting_input");
    expect(still?.pendingMessageIds).toEqual([]);
    expect(skipped).toMatchObject({ status: "done", triggerMessageId: second.id });
    expect((still?.transcript as { catchUpTriage?: unknown } | undefined)?.catchUpTriage).toMatchObject({
      outcome: "run",
      askers: [expect.objectContaining({ userId: bianca.id })],
    });
  });

  test("when the plan is back: the check runs for cosmo instead of skipping the run, and the agent reads it was handled", async () => {
    const { handlers, seen, waiting } = await owing();
    // No early check: only the one when it is back.
    await f.db.delete(schema.outbox).where(eq(schema.outbox.kind, "catch_up.check"));
    const t = waiting.transcript as { usageWait: { since: number } };
    t.usageWait.since = Date.now() - 2 * 24 * 3600_000;
    await f.db
      .update(schema.agentRuns)
      .set({ transcript: { ...t, answerOwed: true } as never })
      .where(eq(schema.agentRuns.id, waiting.id));
    clearPlanLimits();
    await drainOutbox(f.db, handlers, { now: later(3600_000 + RESUME_AFTER_MS + 1000) });
    expect(judgeCalls(f, "catch_up_triage")).toHaveLength(1);
    expect(String(seen[1]?.trigger)).toContain(
      "A quick check judged bianca's ask still open and cosmo's handled by Alya. It can be wrong, so read below.",
    );
  });
});

/** @deimos waits (`wait`) on bianca's "@deimos @alya …"; Alya's run answers the same message. */
async function waitingBeside(wait: "plan" | "budget" | "queued") {
  f = await setup();
  const deps = { db: f.db, pubsub: f.pubsub };
  const bianca = await addMember(f.db, f.org.id, "member", "bianca");
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bianca.id });
  const alya = await createAgent(
    f.db,
    f.owner.id,
    f.org.id,
    { name: "Alya", handle: "alya" },
    { model: "claude-sonnet-5-5" },
  );
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { agentId: alya.id });
  const posted = await postPersonMessage(deps, bianca.id, f.org.id, f.general.id, {
    body: "@deimos @alya o deploy saiu?",
  });
  const asked = await stored(f, posted.id);
  const [dev] = await runsOf(f, f.agent.id);
  const [adas] = await runsOf(f, alya.id);
  if (!dev || !adas) throw new Error("both agents were asked");
  const machineId =
    wait === "queued"
      ? (await pairMachine(deps, f.owner.id, f.org.id, { name: "MacBook", ...RUNNER })).machineId
      : null;
  const resetsAt = later(3 * 3600_000).toISOString();
  const waitingForBrain =
    wait === "queued"
      ? { kind: "claude_code", machineId, code: "busy", waitId: "w1" }
      : wait === "plan"
        ? {
            kind: "claude_code",
            machineId: "",
            code: "plan_limit",
            waitId: "w1",
            waitKey: "plan:m1:claude_code:own",
            resetsAt,
            plan: "Claude",
            since: Date.now(),
          }
        : {
            kind: "model",
            machineId: "",
            code: "budget",
            waitId: "w1",
            waitKey: `budget:${f.agent.id}`,
            resetsAt,
            since: Date.now(),
          };
  await f.db
    .update(schema.agentRuns)
    .set({
      status: "waiting_input",
      startedAt: new Date(),
      waitingMachineId: machineId,
      transcript: { system: [], messages: [], waitingForBrain, usageWait: { since: Date.now(), step: 0 } } as never,
    })
    .where(eq(schema.agentRuns.id, dev.id));
  await f.db
    .update(schema.agentRuns)
    .set({ status: "running", startedAt: new Date() })
    .where(eq(schema.agentRuns.id, adas.id));
  const [running] = await runsOf(f, alya.id);
  const ctx: ToolContext = {
    db: f.db,
    orgId: f.org.id,
    agentId: alya.id,
    runId: adas.id,
    channelId: f.general.id,
    threadRootId: adas.threadRootId,
    triggerMessageId: adas.triggerMessageId,
  };
  const [tool] = await createReleaseAsksToolSource({ pubsub: f.pubsub }).tools(ctx);
  if (!tool || !running) throw new Error("the tool is listed");
  return { deps, bianca, alya, asked, dev, alya_run: running, ctx, tool };
}

describe("release_waiting_agent: an agent that handled the ask lets the one waiting on it go", () => {
  for (const [wait, words] of [
    ["plan", "Deimos (@deimos) is waiting for its plan's limit to reset (back in 3 h)"],
    ["budget", "Deimos (@deimos) is waiting for its monthly budget to renew (back in 3 h)"],
    ["queued", "Deimos (@deimos) is in line for its computer"],
  ] as const) {
    test(`waiting on its ${wait}: told in the context, released with the closed note and Responder mesmo assim`, async () => {
      const { deps, bianca, alya, asked, dev, alya_run, ctx, tool } = await waitingBeside(wait);
      expect(await parkedOnBlock(f.db, alya_run, asked)).toContain(words);
      const out = await tool.execute({ agent: "@deimos", reason: "Respondi que saiu às 14h." }, ctx);
      expect(out.content).toStartWith("Released: Deimos won't answer it later.");
      const [done] = await runsOf(f, f.agent.id);
      expect(done?.status).toBe("done");
      expect(done?.waitingMachineId).toBeNull();
      expect((done?.transcript as { catchUpTriage?: unknown } | undefined)?.catchUpTriage).toMatchObject({
        outcome: "closed",
        releasedBy: alya.id,
      });
      const [note] = await closedNotes(f);
      expect(note?.meta.usageWait).toMatchObject({
        runId: dev.id,
        closed: { reason: "solved", who: { name: "Alya", agentId: alya.id }, askers: [bianca.id] },
      });
      expect((await receiptsFor(f.db, f.org.id, [asked])).get(asked.id)?.handled).toContainEqual(
        expect.objectContaining({ agentId: f.agent.id, status: "done", passed: true }),
      );
      // Nothing waits anymore, so nothing to tell.
      expect(await parkedOnBlock(f.db, alya_run, asked)).toBeNull();
      // Who asked may still ask it to answer.
      expect((await continueRun(deps, bianca.id, f.org.id, dev.id)).runId).toBeTruthy();
    });
  }

  test("its reason is kept in a step of the released run; from a confidential thread's run, no reason is", async () => {
    const stepOf = async (runId: string) =>
      (await f.db.select().from(schema.agentRunSteps).where(eq(schema.agentRunSteps.runId, runId)))
        .map((s) => s.data.releasedBy)
        .find(Boolean);
    const plain = await waitingBeside("plan");
    await plain.tool.execute({ agent: "@deimos", reason: "I said it shipped." }, plain.ctx);
    expect(await stepOf(plain.dev.id)).toEqual({ agentId: plain.alya.id, reason: "I said it shipped." });
    await f.close();
    const sealed = await waitingBeside("plan");
    await sealed.tool.execute(
      { agent: "@deimos", reason: "The record said so." },
      { ...sealed.ctx, confidential: true },
    );
    expect(await stepOf(sealed.dev.id)).toEqual({ agentId: sealed.alya.id, reason: "" });
  });

  test("nothing running is stopped, and nobody else's wait is touched", async () => {
    const { dev, ctx, tool } = await waitingBeside("plan");
    expect((await tool.execute({ agent: "Selena", reason: "x" }, ctx)).content).toStartWith('No agent called "Selena"');
    await f.db
      .update(schema.agentRuns)
      .set({ status: "running", waitingMachineId: null })
      .where(eq(schema.agentRuns.id, dev.id));
    expect((await tool.execute({ agent: "deimos", reason: "x" }, ctx)).content).toStartWith('No agent called "deimos"');
    expect((await runsOf(f, f.agent.id))[0]?.status).toBe("running");
  });

  /** Alya answered bianca's ask in the thread under it and her run ended; `meanwhile` runs while the check is judged. */
  async function handledBeside(wait: "plan" | "queued", meanwhile?: (devRunId: string) => Promise<unknown>) {
    const set = await waitingBeside(wait);
    await f.db.update(schema.agentRuns).set({ status: "done" }).where(eq(schema.agentRuns.agentId, set.alya.id));
    await insertMessage(f.db, {
      orgId: f.org.id,
      channelId: f.general.id,
      threadId: set.asked.id,
      author: { type: "agent", agentId: set.alya.id, runId: null, hop: 1, stretchId: null },
      body: "Saiu às 14h, está em produção.",
    });
    const judge: Judge = {
      name: "fake",
      async ask(request) {
        await meanwhile?.(set.dev.id);
        const people = request.state.participants as Record<string, { name: string }>;
        const key = Object.entries(people).find(([, p]) => p.name === "Alya")?.[0] ?? "nobody";
        return {
          status_a1: { choice: "solved", probabilities: { solved: 0.97, needs_agent: 0.02, not_needed: 0.01 } },
          who_a1: { choice: key, probabilities: { [key]: 0.97 } },
        };
      },
    };
    return { ...set, check: () => checkParkedRun({ db: f.db, pubsub: f.pubsub, judge }, set.dev.id) };
  }

  test("a run that went on and now waits on something else isn't ended by a check judged on its old wait", async () => {
    const { check } = await handledBeside("plan", async (id) => {
      // Meanwhile its plan came back: it went on, and now waits on a question it asked.
      const pending = { calls: [{ toolUseId: "t1", name: "ask_user", questionId: crypto.randomUUID() }] };
      await f.db
        .update(schema.agentRuns)
        .set({ transcript: { system: [], messages: [], pending } as never })
        .where(eq(schema.agentRuns.id, id));
    });
    await f.db.delete(schema.outbox).where(eq(schema.outbox.kind, "agent_run.execute"));
    await check();
    expect((await runsOf(f, f.agent.id))[0]?.status).toBe("waiting_input");
    expect(await closedNotes(f)).toEqual([]);
  });

  test("in line for its computer, it is checked although its next ask for room is due: that claim checks nothing", async () => {
    const { check } = await handledBeside("queued");
    // Its job asking the computer for room again is due now.
    const [due] = await f.db.select().from(schema.outbox).where(eq(schema.outbox.kind, "agent_run.execute"));
    expect(due?.status).toBe("pending");
    await check();
    expect((await runsOf(f, f.agent.id))[0]?.status).toBe("done");
    expect(await closedNotes(f)).toHaveLength(1);
  });

  test("only people's asks are let go: one another agent asked stays with the agent it asked", async () => {
    const { alya, asked, ctx, tool } = await waitingBeside("plan");
    await f.db
      .update(schema.messages)
      .set({ authorType: "agent", authorUserId: null, authorAgentId: alya.id })
      .where(eq(schema.messages.id, asked.id));
    expect((await tool.execute({ agent: "deimos", reason: "x" }, ctx)).content).toStartWith("Nothing was released");
    expect((await runsOf(f, f.agent.id))[0]?.status).toBe("waiting_input");
    expect(await closedNotes(f)).toEqual([]);
  });
});

test("an agent's own question answered meanwhile is withdrawn quietly: it reads who answered, may pass, and posts no 'nobody answered'", async () => {
  const reply = (req: ModelRequest) => {
    if (req.outputSchema) return { chunks: ['{"action":"pass","text":""}'] };
    const last = JSON.stringify(req.messages.at(-1)?.content);
    if (last.includes("Not needed anymore"))
      return { chunks: [], toolUses: [{ name: "pass", input: { reason: "já existe" } }] };
    if (last.includes("Passed")) return { chunks: [] };
    return {
      chunks: [],
      toolUses: [
        {
          name: "ask_user",
          input: {
            question: "Você já tem a conta de revisão?",
            why: "Para não criar uma segunda conta de revisão se ela já existe.",
          },
        },
      ],
    };
  };
  f = await setup({
    reply,
    askUser: true,
    toolSources: [createPassToolSource()],
    judge: (kind, id, state) => {
      if (kind !== "request_triage") return undefined;
      if (id.startsWith("status_"))
        return { choice: "given", probabilities: { given: 0.95, still_needed: 0.03, not_needed: 0.02 } };
      const people = state.participants as Record<string, { name: string }>;
      const key = Object.entries(people).find(([, p]) => p.name === "bianca")?.[0] ?? "nobody";
      return { choice: key, probabilities: { [key]: 0.95 } };
    },
  });
  const deps = { db: f.db, pubsub: f.pubsub };
  const bianca = await addMember(f.db, f.org.id, "member", "bianca");
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bianca.id });
  await postPersonMessage(deps, f.owner.id, f.org.id, f.general.id, { body: "@deimos configura a conta de revisão" });
  // Brought in by the router, as an agent joining a conversation is: it may stay quiet.
  await f.db.update(schema.agentRuns).set({ trigger: "router" });
  await drainOutbox(f.db, f.handlers);
  const [asking] = await runsOf(f, f.agent.id);
  expect(asking?.status).toBe("waiting_input");
  const [question] = await f.db.select().from(schema.agentQuestions);
  expect(question?.status).toBe("open");

  // Someone else says it is already there: no answer on the card, nor one for the agent.
  await postPersonMessage(deps, bianca.id, f.org.id, f.general.id, {
    body: "A conta de revisão já existe, criei ontem.",
  });
  await drainOutbox(f.db, f.handlers, { now: later(2 * 60_000) });

  expect(judgeCalls(f, "request_triage")).toHaveLength(1);
  const [withdrawn] = await f.db.select().from(schema.agentQuestions);
  expect(withdrawn?.status).toBe("canceled");
  const [card] = await f.db
    .select()
    .from(schema.messages)
    .where(eq(schema.messages.id, withdrawn?.messageId ?? ""));
  expect(card?.meta.question).toMatchObject({ withdrawn: true });
  const read = JSON.stringify(f.provider.calls.filter((c) => !c.request.outputSchema).at(-1)?.request.messages);
  expect(read).toContain("Not needed anymore: bianca already answered it here");
  expect(read).not.toContain("nobody will answer it");
  const [ended] = await runsOf(f, f.agent.id);
  expect(ended?.status).toBe("done");
  expect(await loadReplyPolicy(f.db, f.org.id, ended?.id ?? "")).toMatchObject({ mayPass: true });
  // Nothing posted after its card: no "nobody answered my question".
  const lines = (await f.db.select().from(schema.messages).where(eq(schema.messages.authorAgentId, f.agent.id))).filter(
    (m) => !m.meta.questionId && !m.meta.notice,
  );
  expect(lines).toEqual([]);
});
