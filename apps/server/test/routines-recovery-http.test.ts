import { expect, test } from "bun:test";
import { createHttpApi } from "@cyryx-orbit/client/api/http-client";
import { eq, schema, sql } from "@cyryx-orbit/db";
import { drainLocalRuns, drainOutbox, fireDueRoutines, recoverStaleRuns } from "@cyryx-orbit/engine";
import { browser, createTestServer, ORIGIN, seedOrg, signUp, type TestServer } from "./harness";

async function workspace(t: TestServer) {
  const owner = browser(t);
  await signUp(owner, "owner@example.test");
  const { orgId, agentId, channelId } = await seedOrg(owner);
  await t.drain();
  const connect = () =>
    createHttpApi({
      baseUrl: ORIGIN,
      fetch: (input, init) => {
        const url = new URL(input);
        expect(url.origin).toBe(ORIGIN);
        return owner(url.pathname + url.search, {
          method: init.method,
          headers: Object.fromEntries(new Headers(init.headers)),
          body: init.body,
        });
      },
    });
  const create = () =>
    connect().routines.create(orgId, {
      agentId,
      name: "Conferência de pedidos",
      prompt: "Confira os pedidos e publique as novidades.",
      target: { type: "channel", channelId },
      trigger: { type: "schedule", phrase: "dias úteis às 9h" },
    });
  return { orgId, agentId, channelId, connect, create };
}

// Call the production worker tick with its explicit time argument. No run-now route, queue writes or timer mocks.
async function tick(t: TestServer, routineId: string) {
  const { db } = t;
  const deps = { db, pubsub: t.adapters.pubsub };
  const [r] = await db.select().from(schema.routines).where(eq(schema.routines.id, routineId));
  if (!r?.nextRunAt) throw new Error("Schedule has no next slot");
  const at = r.nextRunAt;
  // A fixed daily hour has a per-ID spread of less than one minute.
  const now = new Date(at.getTime() + 60_000);
  expect(await fireDueRoutines(deps, now)).toBe(1);
  expect(await fireDueRoutines(deps, now)).toBe(0);
  const events = await db.select().from(schema.routineRuns).where(eq(schema.routineRuns.routineId, routineId));
  const due = events.filter((row) => row.at.getTime() === at.getTime());
  expect(due).toHaveLength(1);
  expect(due[0]).toMatchObject({ trigger: "schedule", status: "queued" });
  return due[0]!.id;
}

// The only injected database fault: PostgreSQL query_canceled on the preflight statement.
// Neither a real 2-second delay nor a mock of the scheduler, outbox, HTTP API or ledger.
async function drainWithPreflightTimeout(t: TestServer) {
  let faults = 0;
  const original = t.db.transaction;
  t.db.transaction = new Proxy(original, {
    apply(transaction, db, [callback, ...options]) {
      return Reflect.apply(transaction, db, [
        (tx: Parameters<Parameters<typeof original>[0]>[0]) => {
          const exec = tx.execute.bind(tx);
          tx.execute = new Proxy(tx.execute, {
            apply(execute, target, args) {
              const text = args[0]?.queryChunks?.[0]?.value?.[0];
              if (text === "set local statement_timeout = '2s'" && faults === 0) {
                faults++;
                return exec(
                  sql`do $$ begin raise exception using errcode = '57014', message = 'preflight timeout'; end $$`,
                );
              }
              return Reflect.apply(execute, target, args);
            },
          });
          return callback(tx);
        },
        ...options,
      ]);
    },
  });
  try {
    await t.drain();
  } finally {
    t.db.transaction = original;
  }
  expect(faults).toBe(1);
}

test("B25 scheduled preflight skips without a model call or message, retries a timeout and honors the new rule", async () => {
  if (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL) throw new Error("PGlite only");
  const summary = "Resposta do pedido analisada.";
  const t = await createTestServer({ reply: () => ({ chunks: [summary] }) });
  try {
    const { orgId, channelId, create, connect } = await workspace(t);
    const client = connect();
    const root = await client.chat.post(orgId, channelId, { body: "Pedido antigo para conferência." });
    await t.drain();
    const { id } = await create();
    const select = async (preflight: "new(channel.messages)" | "new(channel.posts)") => {
      expect((await client.routines.update(orgId, id, { preflight })).preflight).toBe(preflight);
      expect((await connect().routines.list(orgId)).find((r) => r.id === id)?.preflight).toBe(preflight);
    };
    await select("new(channel.posts)");
    await t.drain();
    const messages = () => t.db.select({ id: schema.messages.id }).from(schema.messages).orderBy(schema.messages.id);
    const runs = () => t.db.select({ id: schema.agentRuns.id }).from(schema.agentRuns).orderBy(schema.agentRuns.id);
    const skipped = async (code: "no_new_messages" | "preflight_timeout") => {
      const before = { calls: t.provider.calls.length, messages: await messages(), runs: await runs() };
      const event = await tick(t, id);
      if (code === "preflight_timeout") await drainWithPreflightTimeout(t);
      else await t.drain();
      const [latest] = await connect().routines.runs(orgId, id);
      expect(latest).toMatchObject({ id: event, status: "skipped", code, link: null });
      expect(latest?.finishedAt).toBeTruthy();
      const [row] = await t.db.select().from(schema.routineRuns).where(eq(schema.routineRuns.id, event));
      expect(row?.agentRunId).toBeNull();
      expect({ calls: t.provider.calls.length, messages: await messages(), runs: await runs() }).toEqual(before);
    };
    await skipped("no_new_messages");
    // A real human reply in a thread is not a new top-level post.
    await client.chat.post(orgId, channelId, { body: "O pedido mudou.", threadId: root.id });
    await t.drain();
    await skipped("no_new_messages");
    await select("new(channel.messages)");
    await skipped("preflight_timeout");
    const calls = t.provider.calls.length;
    const success = await tick(t, id);
    await t.drain();
    expect(t.provider.calls.length).toBeGreaterThan(calls);
    const history = await connect().routines.runs(orgId, id);
    expect(history.map((row) => [row.status, row.code])).toEqual([
      ["silent", null],
      ["skipped", "preflight_timeout"],
      ["skipped", "no_new_messages"],
      ["skipped", "no_new_messages"],
    ]);
    expect(history[0]).toMatchObject({ id: success, summary, link: null });
    await skipped("no_new_messages");
    console.info("B25 real ticks, fake model, SQLSTATE 57014 injected, five HTTP history checks");
  } finally {
    await t.close();
  }
}, 120_000);

test("B26 a scheduled routine resumes after posting, then its original delivery survives failure and a silent run", async () => {
  if (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL) throw new Error("PGlite only");
  const report = "Pedido 402 confirmado.";
  const summary = "Entrega do pedido 402 concluída.";
  const checkpoint = "Posted.";
  let phase: "report" | "fail" | "quiet" = "report";
  let cuts = 0;
  let interrupted: string[] = [];
  let deliveriesRequested = 0;
  const t = await createTestServer({
    reply: (req) => {
      // Setup also calls the provider, without a hand_off tool. Only a routine may request a report here.
      if (!req.tools?.some((tool) => tool.name === "hand_off")) return { chunks: ["Ready."] };
      if (phase === "fail") return { chunks: [], stopReason: "refusal" as const };
      if (phase === "quiet") return { chunks: ["Sem novidades."] };
      const last = JSON.stringify(req.messages.at(-1)?.content ?? "");
      if (last.includes(checkpoint)) {
        if (cuts > 0) return { chunks: [summary] };
        cuts++;
        // Interrupt at the first model call after the actual hand_off result has been stored.
        return {
          chunks: [""],
          hold: Promise.resolve().then(async () => {
            interrupted = await drainLocalRuns(0, { graceMs: 0 });
          }),
        };
      }
      if (last.includes("tool_result")) return { chunks: ["Unexpected tool result."] };
      deliveriesRequested++;
      return { chunks: [], toolUses: [{ name: "hand_off", input: { message: report } }] };
    },
  });
  try {
    const { orgId, channelId, connect, create } = await workspace(t);
    const { id } = await create();
    await t.drain();
    expect(deliveriesRequested).toBe(0);
    const event = await tick(t, id);
    const batch = () => drainOutbox(t.db, t.engine.handlers, { workerId: "before-recovery", maxBatches: 1 });
    await batch(); // routine.run creates the agent run
    await batch(); // its real hand_off writes to the channel before the controlled shutdown
    const [record] = await t.db.select().from(schema.routineRuns).where(eq(schema.routineRuns.id, event));
    if (!record?.agentRunId || !record.messageId) throw new Error("The report was not committed before interruption");
    const runId = record.agentRunId;
    const link = { channelId, threadId: null, messageId: record.messageId };
    expect(deliveriesRequested).toBe(1);
    expect(interrupted).toEqual([runId]);
    expect(cuts).toBe(1);
    const run = async () => (await t.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.id, runId)))[0];
    expect((await run())?.status).toBe("running");
    const jobs = (await t.db.select().from(schema.outbox)).filter(
      (job) => job.kind === "agent_run.execute" && (job.payload as { runId?: string }).runId === runId,
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ status: "pending", attempts: 0, lockedBy: null });
    expect(jobs[0]?.lastError).toContain("interrupted by a server shutdown");
    const deliveries = async () =>
      (await connect().chat.messages(orgId, channelId)).filter((m) => m.body === report).map((m) => m.id);
    expect(await deliveries()).toEqual([link.messageId]);
    const recovery = await recoverStaleRuns({ db: t.db, pubsub: t.adapters.pubsub });
    expect(recovery).toEqual({ resumed: [], failed: [], requeued: [] });
    const before = t.provider.calls.length;
    await drainOutbox(t.db, t.engine.handlers, { workerId: "after-recovery" });
    expect(deliveriesRequested).toBe(1);
    expect((await run())?.status).toBe("done");
    expect(JSON.stringify(t.provider.calls[before]?.request.messages.at(-1)?.content)).toContain(checkpoint);
    expect(cuts).toBe(1);
    expect(await deliveries()).toEqual([link.messageId]);
    const [restored] = await connect().routines.runs(orgId, id);
    expect(restored).toMatchObject({ id: event, status: "reported", summary, link });
    expect(restored?.finishedAt).toBeTruthy();

    phase = "fail";
    const failed = await tick(t, id);
    await t.drain();
    expect((await connect().routines.runs(orgId, id))[0]).toMatchObject({ id: failed, status: "failed" });
    phase = "quiet";
    const quiet = await tick(t, id);
    await t.drain();
    const fresh = connect();
    const history = await fresh.routines.runs(orgId, id);
    expect(history.map((row) => [row.id, row.status])).toEqual([
      [quiet, "silent"],
      [failed, "failed"],
      [event, "reported"],
    ]);
    expect(history.filter((row) => row.link).map((row) => [row.id, row.link])).toEqual([[event, link]]);
    expect(history.filter((row) => row.summary === summary)).toHaveLength(1);
    expect(await deliveries()).toEqual([link.messageId]);
    expect(cuts).toBe(1);
    expect(deliveriesRequested).toBe(1);
    console.info("B26 hand_off persisted, resumed by second worker, one link after failure and silent slot");
  } finally {
    await t.close();
  }
}, 150_000);
