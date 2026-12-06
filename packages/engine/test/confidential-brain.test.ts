import { describe, expect, test } from "bun:test";
import type { Executor } from "@cyryx-orbit/db";
import { confidentialBrainChanged } from "../src/confidential";

const run = { orgId: "org", threadRootId: "root" };

/** A database that holds one confidential thread row (or none) and counts its reads. */
function threadDb(row: { thinksWith: string | null } | null) {
  const reads = { count: 0 };
  const db = {
    select: () => ({
      from: () => ({
        where: async () => {
          reads.count++;
          return row ? [row] : [];
        },
      }),
    }),
  } as unknown as Executor;
  return { db, reads };
}

describe("a confidential run's words stay with one brain and one provider (ADR 0190)", () => {
  test("a run that thought with one provider may not go on with another", async () => {
    const { db } = threadDb(null);
    const changed = await confidentialBrainChanged(db, run, {
      before: "model:anthropic",
      kind: "model",
      thinksWith: "model:openai",
      agentBrain: "model",
    });
    expect(changed).toBe(true);
  });

  test("a model brain's run whose context was read whole may not move to a computer brain", async () => {
    const { db, reads } = threadDb(null);
    const changed = await confidentialBrainChanged(db, run, {
      before: undefined,
      kind: "claude_code",
      thinksWith: "claude_code",
      agentBrain: "model",
    });
    expect(changed).toBe(true);
    expect(reads.count).toBe(0);
  });

  test("a computer brain's own run goes on there, with no read of the thread", async () => {
    const { db, reads } = threadDb({ thinksWith: "model:anthropic" });
    const changed = await confidentialBrainChanged(db, run, {
      before: "claude_code",
      kind: "claude_code",
      thinksWith: "claude_code",
      agentBrain: "claude_code",
    });
    expect(changed).toBe(false);
    expect(reads.count).toBe(0);
  });

  test("a model brain thinks with the provider of the thread's first reader, and only that one", async () => {
    const same = threadDb({ thinksWith: "model:anthropic" });
    const brain = { before: undefined, kind: "model", agentBrain: "model" };
    expect(await confidentialBrainChanged(same.db, run, { ...brain, thinksWith: "model:anthropic" })).toBe(false);
    expect(await confidentialBrainChanged(same.db, run, { ...brain, thinksWith: "model:openai" })).toBe(true);
    expect(same.reads.count).toBe(2);
  });

  test("a thread with no first reader yet, or no row, takes any provider", async () => {
    const unknown = threadDb({ thinksWith: null });
    const none = threadDb(null);
    const brain = { before: undefined, kind: "model", thinksWith: "model:openai", agentBrain: "model" };
    expect(await confidentialBrainChanged(unknown.db, run, brain)).toBe(false);
    expect(await confidentialBrainChanged(none.db, run, brain)).toBe(false);
  });

  test("the same provider as before goes on", async () => {
    const { db } = threadDb({ thinksWith: "model:anthropic" });
    const changed = await confidentialBrainChanged(db, run, {
      before: "model:anthropic",
      kind: "model",
      thinksWith: "model:anthropic",
      agentBrain: "model",
    });
    expect(changed).toBe(false);
  });
});
