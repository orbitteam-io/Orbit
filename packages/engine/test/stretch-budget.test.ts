import { expect, test } from "bun:test";
import { noPlatformCredentials } from "@cyryx-orbit/adapters";
import { eq, schema } from "@cyryx-orbit/db";
import { maxCostNanoUsd } from "@cyryx-orbit/providers";
import { createAgent, createModelGateway } from "../src";
import { reserveStretch } from "../src/stretch-budget";
import { setup } from "./fixtures";

test("router, summary and agent requests share one ledger across agents, failures and rollbacks", async () => {
  let outcome: "ok" | "partial" | "unknown" = "ok";
  const f = await setup({
    reply: () => {
      if (outcome === "unknown") return new Error("No outcome");
      if (outcome === "partial") return { chunks: ["part"], failMidStream: { inputTokens: 3 } };
      return { chunks: ["ok"], costNanoUsd: 7 };
    },
  });
  try {
    const orgId = f.org.id,
      model = f.agent.model;
    const second = await createAgent(
      f.db,
      f.owner.id,
      orgId,
      {
        name: "Team reviewer",
        handle: "reviewer",
        role: "Review",
        instructions: "Review work.",
        credentialId: f.credential.id,
      },
      { model },
    );
    async function run(agentId: string, stretchId: string) {
      const triggerMessageId = crypto.randomUUID();
      const [row] = await f.db
        .insert(schema.agentRuns)
        .values({
          orgId,
          agentId,
          stretchId,
          triggerMessageId,
          threadRootId: triggerMessageId,
          status: "running",
          channelId: f.general.id,
          hop: 1,
          trigger: "mention",
        })
        .returning({ runId: schema.agentRuns.id });
      if (!row) throw new Error("No run");
      return {
        orgId,
        agentId,
        runId: row.runId,
        model,
        system: "abc",
        messages: [{ role: "user" as const, content: "def" }],
        maxTokens: 100,
      };
    }
    const stretch = crypto.randomUUID();
    const a = await run(f.agent.id, stretch),
      b = await run(second.id, stretch);
    const make = (taskLimitNanoUsd: number) =>
      createModelGateway({
        db: f.db,
        providers: { anthropic: f.provider },
        platformCredentials: noPlatformCredentials,
        keyWrappers: [f.keyWrapper],
        taskLimitNanoUsd,
      });
    const amount = maxCostNanoUsd(model, 2, 100);
    const ledger = () => f.db.select().from(schema.orbitRecords).where(eq(schema.orbitRecords.area, "stretch-budget"));
    const gate = make(amount + 6);
    await expect(
      gate.complete({ ...a, kind: "router", outputSchema: { type: "object", description: "full schema costs extra" } }),
    ).rejects.toThrow("insufficient budget");
    await expect(
      gate.stream({ ...b, notes: { text: "additional context", at: 0 }, onDelta: () => {} }),
    ).rejects.toThrow("insufficient budget");
    expect(f.provider.calls).toHaveLength(0);
    const result = await gate.complete({ ...a, kind: "router" });
    expect(result.costNanoUsd).toBe(7);
    expect(await ledger()).toHaveLength(0);
    await expect(gate.complete({ ...b, kind: "summary" })).rejects.toThrow("insufficient budget");
    await expect(gate.stream({ ...b, onDelta: () => {} })).rejects.toThrow("insufficient budget");
    expect(f.provider.calls).toHaveLength(1);
    expect(await f.db.select().from(schema.budgetReservations)).toHaveLength(0);
    await make(amount + 7).stream({ ...b, onDelta: () => {} });
    expect(await ledger()).toHaveLength(0);
    outcome = "partial";
    await expect(make(amount + 14).complete({ ...b, kind: "summary" })).rejects.toThrow();
    expect(await ledger()).toHaveLength(0);
    const partial = await f.db.select().from(schema.usageRecords).where(eq(schema.usageRecords.partial, true));
    expect(partial).toHaveLength(1);
    expect(partial[0]?.runId).toBe(b.runId);
    const independent = await run(second.id, crypto.randomUUID());
    const release = await reserveStretch(f.db, amount, independent, amount);
    if (!release) throw new Error("No hold");
    await expect(
      f.db.transaction(async (tx) => {
        await release(tx);
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    await expect(reserveStretch(f.db, amount, independent, 1)).rejects.toThrow("insufficient budget");
    await release();
    expect(await ledger()).toHaveLength(0);
    outcome = "unknown";
    await expect(gate.complete({ ...independent, kind: "router" })).rejects.toThrow();
    expect(await ledger()).toHaveLength(1);
    await expect(gate.complete({ ...independent, kind: "router" })).rejects.toThrow("insufficient budget");
    outcome = "ok";
    const unscoped = await make(0).complete({ ...independent, kind: "summary", runId: undefined });
    expect(unscoped.costNanoUsd).toBe(7);
  } finally {
    await f.close();
  }
}, 90000);
