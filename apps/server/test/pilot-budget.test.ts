import { expect, test } from "bun:test";
import { and, eq, schema } from "@cyryx-orbit/db";
import { reserveStretch } from "../../../packages/engine/src/stretch-budget";
import { browser, createTestServer, seedOrg, signUp } from "./harness";

test("siblings share a locked stretch budget, with no bypass by cancellation, restart or a different tenant", async () => {
  const server = await createTestServer({ env: { ORBIT_TASK_BUDGET_CENTS: "0" } });
  try {
    const owner = browser(server);
    await signUp(owner, "budget@pilot.example");
    const { orgId, agentId, channelId } = await seedOrg(owner);
    const stretchId = crypto.randomUUID();
    const run = async (stretch: string) => {
      const triggerMessageId = crypto.randomUUID();
      const [row] = await server.db
        .insert(schema.agentRuns)
        .values({
          orgId,
          agentId,
          channelId,
          stretchId: stretch,
          hop: 1,
          triggerMessageId,
          threadRootId: triggerMessageId,
          status: "running",
          trigger: "mention",
        })
        .returning();
      if (!row) throw new Error("Run missing");
      return { agentId, orgId, runId: row.id };
    };
    const one = await run(stretchId),
      two = await run(stretchId),
      other = await run(crypto.randomUUID());
    const reserve = (c: typeof one, amount: number) => reserveStretch(server.db, 100, c, amount);
    const results = await Promise.allSettled([reserve(one, 60), reserve(two, 60)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const winner = results.find((r) => r.status === "fulfilled");
    if (!winner?.value) throw new Error("No reservation");
    await expect(reserve(two, 41)).rejects.toThrow("insufficient budget");
    await expect(reserve({ ...one, orgId: crypto.randomUUID() }, 1)).rejects.toThrow();
    await expect(reserve({ ...one, agentId: crypto.randomUUID() }, 1)).rejects.toThrow();
    await expect(reserve(two, 0)).rejects.toThrow("priced");
    const independent = await reserve(other, 100);
    await independent?.();
    await server.db.insert(schema.usageRecords).values({
      ...one,
      provider: "fixture",
      model: "demo",
      requestedModel: "demo",
      inputTokens: 1,
      outputTokens: 0,
      costNanoUsd: 30,
    });
    await winner.value();
    await winner.value();
    await expect(reserve(two, 71)).rejects.toThrow("insufficient budget");
    const final = await reserve(two, 70);
    await final?.();
    const gate = server.engine.context.gateway;
    await expect(
      gate.stream({
        ...two,
        system: "Test",
        messages: [{ role: "user", content: "example" }],
        maxTokens: 40,
        onDelta: () => {},
      }),
    ).rejects.toThrow("insufficient budget");
    const before = server.provider.calls.length;
    for (const kind of ["router", "summary"] as const) {
      await expect(
        gate.complete({
          ...two,
          kind,
          model: "claude-sonnet-5-5",
          system: "Task",
          messages: [{ role: "user", content: "One" }],
          maxTokens: 40,
        }),
      ).rejects.toThrow("insufficient budget");
    }
    expect(server.provider.calls.length).toBe(before);
    expect(
      await server.db.select().from(schema.budgetReservations).where(eq(schema.budgetReservations.orgId, orgId)),
    ).toHaveLength(0);
    await server.db
      .update(schema.agentRuns)
      .set({ status: "canceled" })
      .where(and(eq(schema.agentRuns.id, one.runId), eq(schema.agentRuns.orgId, orgId)));
    await expect(reserve(one, 10)).rejects.toThrow("no longer active");
  } finally {
    await server.close();
  }
}, 90000);
